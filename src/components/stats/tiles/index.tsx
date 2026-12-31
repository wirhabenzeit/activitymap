'use client';

// The tile-based stats view: the bento grid from shared/stats-tiles.json,
// one titled section per tile group (Now, This year, Patterns). Every tile
// respects sidebar activity filters while retaining the date history needed
// for its own reporting and comparison periods. The grid fills the full width with the regular
// layout's columns, so tiles widen on big screens. Only primary tiles get
// the large headline numerals.
//
// Expandable tiles open a URL-backed focus surface. The dashboard keeps its
// layout, scroll position and mounted controls underneath that surface.
import { ArrowLeft, Maximize2 } from 'lucide-react';
import { useTheme } from 'next-themes';
import {
  Activity,
  type CSSProperties,
  type ReactNode,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { BrowsingEmptyState } from '~/components/list/browsing-empty-state';
import {
  useBrowsingState,
  useRetainedScrollRef,
} from '~/hooks/use-browsing-context';
import {
  useDateFormat,
  useDisplayUnits,
} from '~/hooks/use-display-preferences';
import { useShowRegion } from '~/hooks/use-show-place';
import { useStatsFocus } from '~/hooks/use-stats-focus';
import { openActivityInspection } from '~/lib/browsing-history';
import { bentoRowMinimums, placeBento } from '~/lib/stats/bento';
import { isStatsHistoryLoading } from '~/lib/stats/loading';
import { type StatsActivity } from '~/lib/stats/tile-data';
import { localToday } from '~/lib/stats/tile-series';
import { cn } from '~/lib/utils';
import {
  type StatsTile,
  type StatsTileID,
  statsTileGroups,
  statsTileLayout,
  statsTiles,
} from '~/settings/stats-tiles.generated';

import { type RecapEntry, useRecapEntry } from '../recap/entry';
import { StatsRecap } from '../recap/host';
import { StatsActivityInspector } from './activity-inspector';
import { Measure } from './charts';
import { StatsChoices } from './choices';
import { statsFormat } from './format';
import { tilePalette } from './format';
import { HeadlineValue } from './headline-value';
import { useStatsActivities } from './scope';
import {
  type TileContext,
  type TileSummary,
  type TileView,
  faceOptionLabels,
  optionLabels,
  tileView,
} from './tiles';

type ShownTile = { tile: StatsTile; view: TileView };

const shownTiles: ShownTile[] = statsTiles.flatMap((tile) => {
  const view = tileView(tile.id);
  return view ? [{ tile, view }] : [];
});

const groupTiles = new Map(
  statsTileGroups.map((group) => [
    group.id,
    shownTiles.filter(({ tile }) => tile.group === group.id),
  ]),
);

const expandableTiles = shownTiles.filter(({ view }) => view.expandable);

const toggleOf = (tile: StatsTile) => ('toggle' in tile ? tile.toggle : null);

type TileOptions = Partial<Record<StatsTileID, string>>;
const optionOf = (options: TileOptions, tile: StatsTile) =>
  options[tile.id] ?? toggleOf(tile)?.options[0];

const openStatsActivity = (id: number) => openActivityInspection('stats', id);

export default function StatsTiles() {
  const { query, activities, singleSport } = useStatsActivities();
  const recap = useRecapEntry(query.data);
  const showRegion = useShowRegion(query.data);
  const empty = activities.length === 0;
  const libraryCount = query.data?.length ?? 0;
  const loading = isStatsHistoryLoading(query, empty);
  return (
    <div className="flex h-full min-h-0 flex-col">
      {query.isError && (
        <div role="alert" className="px-4 py-3 text-sm">
          Could not load activity history.{' '}
          <button
            type="button"
            className="underline"
            onClick={() => void query.refetch().catch(() => undefined)}
          >
            Retry
          </button>
        </div>
      )}
      {loading ? (
        <p role="status" className="p-6 text-sm text-muted-foreground">
          Loading activity history…
        </p>
      ) : libraryCount === 0 ? (
        !query.isError && <BrowsingEmptyState libraryCount={0} scope="stats" />
      ) : (
        <>
          {(query.isFetching || query.hasNextPage) && (
            // Spoken only: a visible line would push the dashboard down and
            // back up with every background refresh.
            <p role="status" className="sr-only">
              Loading more history
            </p>
          )}
          <div className="min-h-0 flex-1">
            <StatsActivityInspector activities={query.data ?? []}>
              {(open, detailsOpen, inspection) =>
                empty ? (
                  // The recap covers every sport, so it stays available.
                  <div className="flex h-full flex-col gap-3 overflow-y-auto p-3">
                    {recap?.banner}
                    <div className="flex justify-end">{recap?.button}</div>
                    <BrowsingEmptyState
                      libraryCount={libraryCount}
                      scope="stats"
                    />
                  </div>
                ) : (
                  <StatsTileGrid
                    activities={activities}
                    singleSport={singleSport}
                    onOpenActivity={open}
                    onShowRegion={showRegion}
                    detailsOpen={detailsOpen}
                    recap={recap}
                    {...inspection}
                  />
                )
              }
            </StatsActivityInspector>
          </div>
        </>
      )}
      <StatsRecap
        activities={query.data}
        status={
          query.isError
            ? 'error'
            : loading || query.hasNextPage
              ? 'loading'
              : 'ready'
        }
        onRetry={() => void query.refetch().catch(() => undefined)}
        onOpenActivity={libraryCount > 0 ? openStatsActivity : undefined}
      />
    </div>
  );
}

export function StatsTileGrid({
  activities,
  singleSport = false,
  onOpenActivity,
  onShowRegion,
  detailsOpen = false,
  availableWidth,
  selectedActivityId,
  reportingDay,
  recap,
}: {
  activities: StatsActivity[];
  singleSport?: boolean;
  onOpenActivity?: (id: number) => void;
  onShowRegion?: (code: string) => void;
  detailsOpen?: boolean;
  availableWidth?: number;
  selectedActivityId?: number | null;
  // Fixed reporting date for the development gallery; normal dashboards roll over daily.
  reportingDay?: number;
  recap?: RecapEntry | null;
}) {
  const { resolvedTheme } = useTheme();
  const [today, setToday] = useState(localToday);
  useEffect(() => {
    const update = () => setToday(localToday());
    const timer = window.setInterval(update, 60_000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  const units = useDisplayUnits();
  const dateFormat = useDateFormat();
  const context: TileContext = useMemo(
    () => ({
      activities,
      units,
      dateFormat,
      today: reportingDay ?? today,
      singleSport,
      onOpenActivity,
      onShowRegion,
      availableWidth,
      selectedActivityId,
      palette: tilePalette(resolvedTheme === 'dark'),
    }),
    [
      activities,
      today,
      reportingDay,
      units,
      dateFormat,
      resolvedTheme,
      singleSport,
      onOpenActivity,
      onShowRegion,
      availableWidth,
      selectedActivityId,
    ],
  );

  const { activeID, open, close } = useStatsFocus();
  const [scrollRef, retainScroll] = useRetainedScrollRef('stats:dashboard');
  const previousID = useRef<StatsTileID | null>(null);
  const [options, setOptions] = useBrowsingState('stats:options', {});
  const [calendarDay, setCalendarDay] = useBrowsingState(
    'stats:calendarDay',
    null,
  );
  // Opening a focus only changes which surface is visible. Keep every tile's
  // props referentially stable so the memoized cards and hidden focus views
  // skip re-rendering their charts while the transition is captured and runs.
  const tileContext: TileContext = useMemo(
    () => ({
      ...context,
      calendar: { selectedDay: calendarDay, setSelectedDay: setCalendarDay },
    }),
    [context, calendarDay, setCalendarDay],
  );
  const changeOption = useCallback(
    (id: StatsTileID, option: string) =>
      setOptions((previous) => ({ ...previous, [id]: option })),
    [setOptions],
  );

  useLayoutEffect(() => {
    const previous = previousID.current;
    previousID.current = activeID;
    if (!activeID && previous) {
      const card = scrollRef.current?.querySelector<HTMLElement>(
        `[data-tile-id="${previous}"]`,
      );
      (
        card?.querySelector<HTMLButtonElement>('button[aria-expanded]') ?? card
      )?.focus({ preventScroll: true });
    }
  }, [activeID, scrollRef]);

  useEffect(() => {
    if (!activeID || detailsOpen) return;
    const onKey = (event: KeyboardEvent) => {
      // A nested dialog can unmount before this event reaches window.
      const fromDialog = event
        .composedPath()
        .some(
          (node) =>
            node instanceof Element && node.getAttribute('role') === 'dialog',
        );
      if (event.key === 'Escape' && !event.defaultPrevented && !fromDialog) {
        event.preventDefault();
        close();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeID, detailsOpen, close]);

  return (
    <Measure retainSize className="relative h-full min-h-0 w-full">
      {({ width: focusWidth, height: focusHeight }) => (
        <>
          <div
            ref={retainScroll}
            data-stats-dashboard
            inert={Boolean(activeID)}
            aria-hidden={Boolean(activeID)}
            className={cn(
              'h-full w-full overflow-y-auto overscroll-y-contain [overflow-anchor:none]',
              activeID && 'invisible',
            )}
          >
            <Measure retainSize className="h-full w-full">
              {({ width }) => {
                const padding = width < 520 ? 12 : 16;
                return (
                  <div className="flex flex-col gap-5" style={{ padding }}>
                    {recap?.banner}
                    {statsTileGroups.map((group) => (
                      <BentoGroup
                        key={group.id}
                        title={group.title}
                        action={
                          group.id === 'thisYear' ? recap?.button : undefined
                        }
                        tiles={groupTiles.get(group.id) ?? []}
                        width={width - 2 * padding}
                        context={tileContext}
                        activeID={activeID}
                        options={options}
                        onOption={changeOption}
                        onExpand={open}
                      />
                    ))}
                  </div>
                );
              }}
            </Measure>
          </div>
          {expandableTiles.map(({ tile, view }) => (
            <Activity
              key={tile.id}
              mode={activeID === tile.id ? 'visible' : 'hidden'}
            >
              <div className="absolute inset-0 bg-background">
                <TileFocusSurface
                  tile={tile}
                  view={view}
                  context={tileContext}
                  focusWidth={focusWidth}
                  focusHeight={focusHeight}
                  option={optionOf(options, tile)}
                  onOption={changeOption}
                  onBack={close}
                />
              </div>
            </Activity>
          ))}
        </>
      )}
    </Measure>
  );
}

const { regular, compact, narrow, gap } = statsTileLayout;

const TileFocusSurface = memo(function TileFocusSurface({
  tile,
  view,
  context,
  focusWidth,
  focusHeight,
  option,
  onOption,
  onBack,
}: {
  tile: StatsTile;
  view: TileView;
  context: TileContext;
  focusWidth: number;
  focusHeight: number;
  option: string | undefined;
  onOption: (id: StatsTileID, option: string) => void;
  onBack: () => void;
}) {
  const focusContext = useMemo(
    () => ({
      ...context,
      focusWidth,
      focusChartHeight: Math.max(
        150,
        Math.min(
          focusWidth >= 760
            ? 400
            : tile.id === 'monthVsLastMonth' || tile.id === 'yearToDate'
              ? 200
              : 300,
          focusHeight * 0.48,
          focusHeight - 220,
        ),
      ),
    }),
    [context, focusWidth, focusHeight, tile.id],
  );
  return (
    <TileFocusView
      tile={tile}
      view={view}
      context={focusContext}
      option={option}
      onOption={(next) => onOption(tile.id, next)}
      onBack={onBack}
    />
  );
});

const BentoGroup = memo(function BentoGroup({
  title,
  action,
  tiles,
  width,
  context,
  activeID,
  options,
  onOption,
  onExpand,
}: {
  title: string;
  action?: ReactNode;
  tiles: ShownTile[];
  width: number;
  context: TileContext;
  activeID: StatsTileID | null;
  options: TileOptions;
  onOption: (id: StatsTileID, option: string) => void;
  onExpand: (id: StatsTileID) => void;
}) {
  const grid =
    width >= regular.minWidth
      ? regular
      : width >= compact.minWidth
        ? compact
        : narrow;
  const placements = placeBento(
    // Seven weekday rows need less vertical space in the web bento grid.
    // Native cards size their content independently of the shared spans.
    tiles.map(({ tile }) =>
      tile.id === 'activityCalendar' ? { ...tile.span, rows: 1 } : tile.span,
    ),
    grid.columns,
  );
  const rowMinimums = bentoRowMinimums(
    tiles.map(({ tile }) => ({
      minHeight:
        tile.id === 'activityCalendar'
          ? 360
          : 'minHeight' in tile
            ? tile.minHeight
            : undefined,
    })),
    placements,
    grid.rowHeight,
    gap,
  );
  if (tiles.length === 0) return null;
  return (
    <section aria-label={title}>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {title}
        </h2>
        {action}
      </div>
      <div
        className="grid"
        style={{
          gap,
          gridTemplateColumns: `repeat(${grid.columns}, minmax(0, 1fr))`,
          gridTemplateRows: rowMinimums
            .map((minimum) => `minmax(${minimum}px, auto)`)
            .join(' '),
        }}
      >
        {tiles.map(({ tile, view }, index) => {
          const placement = placements[index]!;
          return (
            <TileCard
              key={tile.id}
              tile={tile}
              view={view}
              context={context}
              inlineDetails={tile.id === 'sportMix' && width >= 760}
              large={'primary' in tile && tile.primary}
              focused={tile.id === activeID}
              option={optionOf(options, tile)}
              onOption={onOption}
              onExpand={onExpand}
              gridColumn={`${placement.column} / span ${placement.columns}`}
              gridRow={`${placement.row} / span ${placement.rows}`}
            />
          );
        })}
      </div>
    </section>
  );
});

function Headline({
  summary,
  size,
  controls,
}: {
  summary: TileSummary;
  size: 'tile' | 'large';
  controls?: ReactNode;
}) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="mt-1 max-w-full min-w-0 shrink-0">
          <HeadlineValue
            value={summary.value}
            unit={summary.unit}
            size={size}
          />
        </div>
        {controls}
      </div>
      <div className="shrink-0 text-xs text-muted-foreground">
        {summary.sub}
      </div>
    </>
  );
}

const TileCard = memo(function TileCard({
  tile,
  view,
  context: sharedContext,
  inlineDetails,
  large,
  focused,
  option,
  onOption: onTileOption,
  onExpand: onTileExpand,
  gridColumn,
  gridRow,
}: {
  tile: StatsTile;
  view: TileView;
  context: TileContext;
  inlineDetails: boolean;
  large: boolean;
  focused: boolean;
  option: string | undefined;
  onOption: (id: StatsTileID, option: string) => void;
  onExpand: (id: StatsTileID) => void;
  gridColumn: string;
  gridRow: string;
}) {
  const context = useMemo(
    () => ({ ...sharedContext, inlineDetails }),
    [sharedContext, inlineDetails],
  );
  const onOption = (next: string) => onTileOption(tile.id, next);
  const onExpand = () => onTileExpand(tile.id);
  const style: CSSProperties = { gridColumn, gridRow };
  const toggle = toggleOf(tile);
  const summary = view.summary(context, option);
  const headlineControls = Boolean(view.headlineControls && summary && toggle);
  const controls = toggle ? (
    <FaceSwitch
      label={`${tile.title}: ${toggle.label}`}
      options={toggle.options}
      value={option}
      onChange={onOption}
    />
  ) : null;
  return (
    <section
      aria-label={tile.title}
      data-tile-id={tile.id}
      tabIndex={-1}
      className="group @container relative min-w-0 overflow-hidden rounded-lg border bg-card text-left text-card-foreground shadow-xs"
      style={style}
    >
      <div className="flex h-full min-w-0 flex-col p-3.5">
        <div className="flex min-h-11 items-center justify-between gap-2">
          <h3 className="text-[13px] font-medium">{tile.title}</h3>
          {view.expandable && !context.inlineDetails && (
            <button
              type="button"
              aria-expanded={focused}
              aria-label={`Expand ${tile.title}`}
              title={`Expand ${tile.title}`}
              onClick={onExpand}
              className="-mr-2 flex size-11 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
            >
              <Maximize2 aria-hidden="true" className="size-3.5" />
            </button>
          )}
        </div>
        {tile.id !== 'activityCalendar' && (
          <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <span className="text-[11px] text-muted-foreground">
              {(view.compactPeriod ?? view.period)(context, option)}
            </span>
            {!headlineControls && controls}
          </div>
        )}
        {summary && (
          <Headline
            summary={{ ...summary, unit: summary.compactUnit ?? summary.unit }}
            size={large ? 'large' : 'tile'}
            controls={headlineControls ? controls : undefined}
          />
        )}
        {view.face(
          {
            ...context,
            onExpand,
            calendarControls:
              tile.id === 'activityCalendar' ? controls : undefined,
          },
          option,
          false,
        )}
        {context.inlineDetails && view.more?.(context, option)}
      </div>
    </section>
  );
});

export function TileFocusView({
  tile,
  view,
  context,
  option,
  onOption,
  onBack,
}: {
  tile: StatsTile;
  view: TileView;
  context: TileContext;
  option: string | undefined;
  onOption: (option: string) => void;
  onBack: () => void;
}) {
  const backRef = useRef<HTMLButtonElement>(null);
  const [, retainScroll] = useRetainedScrollRef(`stats:focus:${tile.id}`);
  useLayoutEffect(() => {
    backRef.current?.focus({ preventScroll: true });
  }, []);
  const toggle = toggleOf(tile);
  const summary = view.summary(context, option);
  const explorerFocus = [
    'monthVsLastMonth',
    'yearToDate',
    'weeklyVolume',
    'distanceVsElevation',
  ].includes(tile.id);
  const sideBySide =
    (context.focusWidth ?? 0) >= 1000 &&
    Boolean(view.insight ?? view.more) &&
    tile.id !== 'sportMix';
  return (
    <section
      data-stats-focus={tile.id}
      aria-label={`${tile.title} focus view`}
      className="@container flex h-full min-h-0 flex-col bg-card text-card-foreground"
    >
      {!explorerFocus && (
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-2">
          <div className="flex min-w-0 items-center gap-3">
            <button
              ref={backRef}
              type="button"
              onClick={onBack}
              className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
              aria-label={
                context.selectedActivityId
                  ? `Back to ${tile.title}`
                  : 'Back to stats dashboard'
              }
            >
              <ArrowLeft aria-hidden="true" className="size-4" />
              Back
            </button>
            <h1 className="text-base font-medium">{tile.title}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {toggle && (
              <FaceSwitch
                label={`${tile.title}: ${toggle.label}`}
                options={toggle.options}
                value={option}
                onChange={onOption}
              />
            )}
          </div>
        </header>
      )}
      <div
        ref={retainScroll}
        data-stats-focus-scroll
        className={cn(
          'min-h-0 flex-1 overflow-y-auto overscroll-y-contain',
          explorerFocus ? 'px-4 py-3' : 'p-4',
        )}
      >
        <div
          className={cn(
            'mx-auto w-full',
            tile.id === 'sportMix' || tile.id === 'countries'
              ? 'max-w-3xl'
              : tile.id === 'distanceVsElevation'
                ? 'max-w-6xl'
                : 'max-w-7xl',
          )}
        >
          {!explorerFocus && view.expandedPeriod !== null && (
            <p className="mb-2 text-xs text-muted-foreground">
              {view.expandedPeriod ?? view.period(context, option)}
            </p>
          )}
          {view.detail ? (
            view.detail(
              explorerFocus
                ? {
                    ...context,
                    focusControls: {
                      back: (
                        <button
                          ref={backRef}
                          type="button"
                          onClick={onBack}
                          aria-label={
                            context.selectedActivityId
                              ? `Back to ${tile.title}`
                              : 'Back to stats dashboard'
                          }
                          className="flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <ArrowLeft aria-hidden="true" className="size-4" />
                        </button>
                      ),
                      metric: toggle ? (
                        <FaceSwitch
                          descriptive
                          label={`${tile.title}: ${toggle.label}`}
                          options={toggle.options}
                          value={option}
                          onChange={onOption}
                        />
                      ) : null,
                    },
                  }
                : context,
              option,
            )
          ) : (
            <div
              className={cn(
                'grid gap-6',
                sideBySide &&
                  'grid-cols-[minmax(0,3fr)_minmax(300px,2fr)] items-start',
              )}
            >
              <div className="min-w-0">
                {summary && <Headline summary={summary} size="large" />}
                {view.face(context, option, true)}
              </div>
              {(view.insight ?? view.more) && (
                <div className="min-w-0">
                  {(view.insight ?? view.more)?.(context, option)}
                </div>
              )}
            </div>
          )}
          {!view.detail && view.insight && view.more?.(context, option)}
        </div>
      </div>
    </section>
  );
}

function FaceSwitch({
  label,
  options,
  value,
  onChange,
  descriptive = false,
}: {
  label: string;
  options: readonly string[];
  value: string | undefined;
  onChange: (value: string) => void;
  descriptive?: boolean;
}) {
  const { metricUnit } = statsFormat(useDisplayUnits());
  return (
    <StatsChoices
      label={label}
      options={options}
      value={value}
      onChange={onChange}
      compact
      accessibleLabel={(option) => optionLabels[option] ?? option}
      visibleLabel={(option) => {
        const shortLabel =
          option === 'distance'
            ? metricUnit.distance
            : option === 'elevation'
              ? metricUnit.elevation
              : (faceOptionLabels[option] ?? option);
        const fullLabel =
          (
            {
              distance: 'Distance',
              time: 'Time',
              elevation: 'Elevation',
              count: 'Activities',
            } as Record<string, string>
          )[option] ??
          optionLabels[option] ??
          option;
        return descriptive ? (
          <>
            <span className="hidden text-xs @min-[320px]:inline">
              {fullLabel}
            </span>
            <span className="@min-[320px]:hidden">{shortLabel}</span>
          </>
        ) : (
          shortLabel
        );
      }}
    />
  );
}
