'use client';

import { List, Map as MapIcon } from 'lucide-react';
import { useMemo } from 'react';

import { Button } from '~/components/ui/button';
import {
  useDateFormat,
  useDisplayUnits,
  useFormattingLocale,
} from '~/hooks/use-display-preferences';
import type { Activity } from '~/lib/activity';
import { placeKindLabel } from '~/lib/activity-places';
import { formatPreferredDate } from '~/lib/date-preferences';
import { type VisitSport, placeHistory } from '~/lib/place-history';
import type { LibraryPlace } from '~/lib/place-library';
import { numberFormatter } from '~/lib/presentation/formatters';
import { describeRegions } from '~/lib/regions';
import { formatMeasurement } from '~/lib/units';
import { cn } from '~/lib/utils';
import { aliasMap, categorySettings } from '~/settings/category';

import { PlaceBadge } from './place-badge';

/** Below these, the charts say less than the visit list. */
const YEARS_MIN_VISITS = 2;
const SEASON_MIN_VISITS = 5;

type History = ReturnType<typeof placeHistory<Activity>>;

/** Everything known about one place, over the whole library. The filters only
 * mark which visits they include. */
export function PlacePage({
  place,
  byID,
  matching,
  filtered,
  onOpenActivity,
  onShow,
}: {
  place: LibraryPlace;
  byID: ReadonlyMap<number, Activity>;
  /** The activities the filters include. */
  matching: ReadonlySet<number>;
  filtered: boolean;
  onOpenActivity: (id: number) => void;
  onShow: (destination: 'map' | 'list') => void;
}) {
  const units = useDisplayUnits();
  const locale = useFormattingLocale();
  const dateFormat = useDateFormat();
  const history = useMemo(
    () => placeHistory(place, byID, new Date().getFullYear()),
    [place, byID],
  );
  const count = place.activityCount;
  const included = place.activityIds.filter((id) => matching.has(id)).length;
  const date = (value: Date | string) =>
    formatPreferredDate(value, dateFormat, locale);
  return (
    <div className="space-y-5 p-4 text-sm" data-testid="place-page">
      <header className="flex items-center gap-3">
        <PlaceBadge place={place} className="size-9" />
        <div className="min-w-0 flex-1">
          <h2 className="text-base leading-5 font-semibold break-words">
            {place.name}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {placeKindLabel(place)}
            {place.elevationM !== null &&
              ` · ${formatMeasurement(place.elevationM, 'elevation', units, locale)}`}
          </p>
          {place.regions && place.regions.length > 0 && (
            <p
              className="text-xs text-muted-foreground"
              data-testid="place-regions"
            >
              {describeRegions(place.regions)}
            </p>
          )}
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="size-11 text-[var(--activity-accent)]"
          aria-label="Show activities"
          title="Show activities"
          onClick={() => onShow('list')}
        >
          <List aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-11 text-[var(--activity-accent)]"
          aria-label="Show on map"
          title="Show on map"
          onClick={() => onShow('map')}
        >
          <MapIcon aria-hidden />
        </Button>
      </header>

      <dl className="grid grid-cols-3 gap-2 border-y py-3 text-center">
        {[
          [count === 1 ? 'Visit, all time' : 'Visits, all time', count],
          ['First visit', date(place.firstVisit)],
          ['Last visit', date(place.latestVisit)],
        ].map(([label, value]) => (
          <div key={label} className="flex flex-col-reverse">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      {filtered && (
        <p
          className="rounded-md bg-header-background/10 px-3 py-2 text-xs"
          data-testid="place-filter-match"
        >
          <strong>
            {included} of {count}
          </strong>{' '}
          {count === 1 ? 'visit matches' : 'visits match'} your filters
        </p>
      )}

      {count >= YEARS_MIN_VISITS && <VisitsPerYear history={history} />}
      {count >= SEASON_MIN_VISITS && (
        <TimeOfYear months={history.months} locale={locale} />
      )}
      {history.longestGapDays > 0 && (
        <p className="text-xs text-muted-foreground">
          Longest gap between visits:{' '}
          {formatGap(history.longestGapDays, locale)}
        </p>
      )}

      <section aria-label="Activities">
        <h3 className="mb-1 font-semibold text-muted-foreground">Activities</h3>
        <ul>
          {history.visits.map((activity) => {
            const group = categorySettings[sportGroup(activity)];
            const outside = !matching.has(activity.id);
            return (
              <li key={activity.id} className="border-t">
                <button
                  type="button"
                  data-visit-id={activity.id}
                  className="flex min-h-12 w-full cursor-pointer items-center gap-3 px-1 py-1.5 text-left hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                  onClick={() => onOpenActivity(activity.id)}
                >
                  <group.icon
                    className={cn('size-5 shrink-0', outside && 'opacity-40')}
                    color={group.color}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        'block truncate',
                        outside ? 'text-muted-foreground' : 'font-medium',
                      )}
                    >
                      {activity.name}
                      {outside && (
                        <span className="sr-only"> (hidden by filters)</span>
                      )}
                    </span>
                    <span className="block text-xs text-muted-foreground tabular-nums">
                      {formatMeasurement(
                        activity.distance,
                        'distance',
                        units,
                        locale,
                      )}
                      {' · ↑ '}
                      {formatMeasurement(
                        activity.total_elevation_gain,
                        'elevation',
                        units,
                        locale,
                      )}
                    </span>
                  </span>
                  <span
                    className={cn(
                      'shrink-0 text-xs tabular-nums',
                      outside && 'text-muted-foreground',
                    )}
                  >
                    {date(activity.start_date_local)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

const sportGroup = (activity: Pick<Activity, 'sport_type'>): VisitSport =>
  aliasMap[activity.sport_type] ?? 'misc';

function formatGap(days: number, locale: string) {
  const [value, unit] =
    days >= 730
      ? [days / 365.25, 'year']
      : days >= 60
        ? [Math.round(days / 30.44), 'month']
        : [days, 'day'];
  return numberFormatter(locale, {
    style: 'unit',
    unit,
    unitDisplay: 'long',
    maximumFractionDigits: 1,
  }).format(value);
}

const BAR_HEIGHT = 56;

function VisitsPerYear({ history: { years, sports } }: { history: History }) {
  const most = Math.max(...years.map(({ total }) => total));
  // Fixed category order, so a sport keeps its place and colour everywhere.
  const groups = (Object.keys(categorySettings) as VisitSport[]).filter(
    (group) => sports.has(group),
  );
  const every = Math.ceil(years.length / 14);
  const short = years.length > 6;
  const describe = (counts: ReadonlyMap<VisitSport, number>) =>
    groups
      .filter((group) => counts.has(group))
      .map((group) => `${counts.get(group)} ${categorySettings[group].name}`)
      .join(', ') || 'no visits';
  return (
    <section>
      <h3 className="mb-2 font-semibold text-muted-foreground">
        Visits per year
      </h3>
      <div
        role="img"
        data-testid="place-years"
        aria-label={`Visits per year: ${years
          .filter(({ total }) => total)
          .map((year) => `${year.year}: ${describe(year.sports)}`)
          .join('; ')}`}
        className="flex text-[11px] text-muted-foreground tabular-nums"
      >
        {years.map(({ year, total, sports: counts }, index) => (
          <div
            key={year}
            className="flex min-w-0 flex-1 flex-col items-center"
            title={`${year}: ${describe(counts)}`}
          >
            <div
              className="flex w-[min(18px,75%)] flex-1 flex-col justify-end gap-0.5"
              style={{ minHeight: BAR_HEIGHT + 24 }}
            >
              {total > 0 && <span className="text-center">{total}</span>}
              {groups
                .filter((group) => counts.has(group))
                .map((group, segment) => (
                  <span
                    key={group}
                    className={cn(segment === 0 && 'rounded-t')}
                    style={{
                      height: (counts.get(group)! / most) * BAR_HEIGHT,
                      backgroundColor: categorySettings[group].color,
                    }}
                  />
                ))}
            </div>
            <span className="w-full border-t pt-0.5 text-center whitespace-nowrap">
              {/* Label from the latest year backwards when space is short. */}
              {(years.length - 1 - index) % every === 0
                ? short
                  ? `’${String(year).slice(-2)}`
                  : year
                : '\u00a0'}
            </span>
          </div>
        ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {groups.map((group) => (
          <li key={group} className="flex items-center gap-1.5">
            <span
              className="size-2.5 rounded-xs"
              style={{ backgroundColor: categorySettings[group].color }}
              aria-hidden
            />
            {categorySettings[group].name}
            <span className="text-muted-foreground tabular-nums">
              {sports.get(group)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function TimeOfYear({
  months,
  locale,
}: {
  months: readonly number[];
  locale: string;
}) {
  const most = Math.max(...months);
  const name = (month: number, style: 'narrow' | 'long') =>
    new Intl.DateTimeFormat(locale, { month: style, timeZone: 'UTC' }).format(
      Date.UTC(2024, month, 1),
    );
  return (
    <section>
      <h3 className="mb-2 font-semibold text-muted-foreground">Time of year</h3>
      <div
        role="img"
        data-testid="place-months"
        aria-label={`Visits by month: ${months
          .flatMap((count, month) =>
            count ? [`${name(month, 'long')}: ${count}`] : [],
          )
          .join(', ')}`}
        className="grid grid-cols-12 gap-1 text-center text-[11px] text-muted-foreground tabular-nums"
      >
        {months.map((count, month) => (
          <div key={month} title={`${name(month, 'long')}: ${count}`}>
            <div
              className="mb-1 flex h-7 items-center justify-center rounded bg-muted text-foreground"
              style={
                count
                  ? {
                      backgroundColor: `color-mix(in srgb, var(--activity-accent) ${15 + (35 * count) / most}%, var(--color-background))`,
                    }
                  : undefined
              }
            >
              {count || ''}
            </div>
            {name(month, 'narrow')}
          </div>
        ))}
      </div>
    </section>
  );
}
