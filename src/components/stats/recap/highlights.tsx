'use client';

import { ChevronRight } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { type CSSProperties, type ReactNode, useRef } from 'react';

import { statsFormat } from '~/components/stats/tiles/format';
import { PLACE_SYMBOLS, type PlaceKind } from '~/lib/place-symbols';
import { type RecapPlaces, type StandoutKind } from '~/lib/stats/recap';
import { recapRoutePath } from '~/lib/stats/recap-routes';
import { dayOf } from '~/lib/stats/tile-data';
import { monthStart } from '~/lib/stats/tile-series';
import { type UnitSystem } from '~/lib/units';
import { categorySettings } from '~/settings/category';

import { RouteCanvas } from './cards';
import { recapColor } from './colors';
import {
  CountUp,
  type RecapCardProps,
  Rise,
  type StoryActivity,
  dayMonth,
  month,
  plural,
} from './parts';
import { useTimeline } from './timeline';

const accent = '#FFCA3A';
const playState = (paused: boolean) =>
  ({ '--recap-play': paused ? 'paused' : 'running' }) as CSSProperties;

export function SportsCard({ recap, sports, units, paused }: RecapCardProps) {
  const { formatWithUnit } = statsFormat(units);
  const [top] = sports;
  if (!top) return null;
  const monthTotals = Array.from({ length: 12 }, (_, index) =>
    sports.reduce((sum, sport) => sum + sport.months[index]!, 0),
  );
  const tallest = Math.max(...monthTotals);
  return (
    <div className="my-auto short:flex short:items-center short:gap-10">
      <div className="short:w-1/2">
        <Rise className="text-xl font-medium text-white/70">
          You spent the most time on
        </Rise>
        <Rise
          delay={0.1}
          className="mt-1 text-[clamp(2.5rem,min(12cqw,15svh),5rem)] leading-none font-bold tracking-tighter text-balance"
        >
          <span style={{ color: recapColor(top.sport) }}>
            {categorySettings[top.sport].name}
          </span>
        </Rise>
        <div
          aria-hidden="true"
          className="mt-8 flex h-[clamp(7rem,20svh,12rem)] gap-[1.2cqw] short:mt-4 short:h-[8.5rem]"
          style={playState(paused)}
        >
          {monthTotals.map((total, index) => (
            <div key={index} className="flex min-w-0 flex-1 flex-col">
              <div className="flex min-h-0 flex-1 flex-col justify-end">
                <div
                  className="recap-grow flex flex-col-reverse gap-px overflow-hidden rounded-t-[3px]"
                  style={{
                    height: `${(total / tallest) * 100}%`,
                    animationDelay: `${400 + index * 130}ms`,
                  }}
                >
                  {sports.map(({ sport, months }) =>
                    months[index]! > 0 ? (
                      <span
                        key={sport}
                        style={{
                          flexGrow: months[index]!,
                          backgroundColor: recapColor(sport),
                        }}
                      />
                    ) : null,
                  )}
                </div>
              </div>
              <span className="mt-1.5 text-center text-[11px] leading-none text-white/60">
                {month(monthStart(recap.year, index), 'narrow')}
              </span>
            </div>
          ))}
        </div>
      </div>
      <ul className="mt-7 space-y-3.5 short:mt-0 short:flex-1 short:space-y-0.5">
        {sports.map(({ sport, share, time, count }, index) => (
          <li key={sport}>
            <Rise
              delay={1.6 + index * 0.2}
              className="flex items-baseline gap-3"
            >
              <span
                className="size-2.5 shrink-0 rounded-[3px]"
                style={{ backgroundColor: recapColor(sport) }}
              />
              <span className="min-w-0">
                <span className="block font-semibold">
                  {categorySettings[sport].name}
                </span>
                <span className="block text-sm text-white/65">
                  {formatWithUnit(time, 'time')},{' '}
                  {plural(count, 'activity', 'activities')}
                </span>
              </span>
              <span className="ml-auto text-2xl font-semibold tracking-tight tabular-nums">
                {share < 0.01 ? '<1' : Math.round(share * 100)}%
              </span>
            </Rise>
          </li>
        ))}
      </ul>
    </div>
  );
}

const chart = { width: 600, height: 220 };

/** Hours over the last 30 days, drawn through the year. */
function RollingLine({ recap, peak, paused }: RecapCardProps) {
  const clip = useRef<SVGRectElement>(null);
  useTimeline(3600, paused, (now) =>
    clip.current?.setAttribute('width', String(now * chart.width)),
  );
  const { rolling, best30Days } = peak!;
  const yearDays = monthStart(recap.year + 1, 0) - recap.first;
  const highest = Math.max(...rolling);
  const x = (day: number) => ((day + 0.5) / yearDays) * chart.width;
  const y = (value: number) =>
    chart.height - (value / highest) * (chart.height - 16);
  const line = rolling
    .map((value, day) => `${x(day).toFixed(1)},${y(value).toFixed(1)}`)
    .join('L');
  const id = `recap-rolling-${recap.year}`;
  const band = best30Days && {
    from: x(best30Days.start - recap.first - 0.5),
    to: x(best30Days.end - recap.first + 0.5),
  };
  return (
    <div aria-hidden="true">
      <svg
        viewBox={`0 0 ${chart.width} ${chart.height}`}
        preserveAspectRatio="none"
        className="block h-[clamp(7rem,22svh,13rem)] w-full overflow-visible short:h-[5.5rem]"
      >
        <defs>
          <clipPath id={id}>
            <rect ref={clip} width="0" height={chart.height} />
          </clipPath>
        </defs>
        <g clipPath={`url(#${id})`}>
          {band && (
            <rect
              x={band.from}
              width={band.to - band.from}
              height={chart.height}
              fill={accent}
              opacity={0.22}
            />
          )}
          <path
            d={`M${x(0)},${chart.height}L${line}L${x(rolling.length - 1)},${chart.height}Z`}
            fill="white"
            opacity={0.1}
          />
          <path
            d={`M${line}`}
            fill="none"
            stroke="white"
            strokeWidth={2.5}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </g>
      </svg>
      <div className="mt-2 flex border-t border-white/20 pt-1.5 text-center text-[11px] leading-none text-white/60">
        {Array.from({ length: 12 }, (_, index) => (
          <span key={index} className="flex-1">
            {month(monthStart(recap.year, index), 'narrow')}
          </span>
        ))}
      </div>
    </div>
  );
}

export function PeakCard(props: RecapCardProps) {
  const { recap, peak, units, paused } = props;
  if (!peak) return null;
  const { biggestMonth, best30Days } = peak;
  const { formatWithUnit, metricUnit } = statsFormat(units);
  return (
    <div className="my-auto">
      <Rise className="text-xl font-medium text-white/70">
        Your biggest month was
      </Rise>
      <Rise
        delay={0.1}
        className="mt-1 text-[clamp(3rem,min(16cqw,16svh),6.5rem)] leading-none font-bold tracking-tighter"
      >
        {month(monthStart(recap.year, biggestMonth.month), 'long')}
      </Rise>
      <Rise
        delay={0.25}
        className="mt-3 text-lg text-white/80 short:mt-1.5 short:text-base"
      >
        <CountUp
          value={biggestMonth.time}
          metric="time"
          units={units}
          paused={paused}
        />{' '}
        {metricUnit.time} moving,{' '}
        {plural(biggestMonth.count, 'activity', 'activities')}
      </Rise>
      <div className="short:mt-3 short:flex short:items-center short:gap-10">
        <Rise delay={0.4} className="mt-9 short:mt-0 short:w-3/5">
          <RollingLine {...props} />
          <p className="mt-2 text-xs text-white/60">
            Hours moving over the last 30 days
          </p>
        </Rise>
        {best30Days && (
          <Rise delay={3.4} className="mt-8 short:mt-0">
            <div className="text-sm font-medium" style={{ color: accent }}>
              Best 30 days
            </div>
            <div className="mt-0.5 text-4xl font-semibold tracking-tight short:text-3xl">
              {formatWithUnit(best30Days.time, 'time')}
            </div>
            <div className="mt-1 text-sm text-white/65">
              {dayMonth(best30Days.start)} to {dayMonth(best30Days.end)}
            </div>
          </Rise>
        )}
      </div>
    </div>
  );
}

const standoutLabel: Record<StandoutKind, string> = {
  distance: 'Longest distance',
  elevation: 'Most climbing',
  time: 'Longest time out',
  kudos: 'Most kudos',
};
function standoutTitle(kinds: StandoutKind[]) {
  const text = kinds.map((kind) => standoutLabel[kind]);
  return text
    .map((label, index) => (index ? label.toLowerCase() : label))
    .join(', ')
    .replace(/, ([^,]*)$/, ' and $1');
}

function RouteThumbnail({
  activity,
  delay,
}: {
  activity: StoryActivity;
  delay: number;
}) {
  const reduced = useReducedMotion();
  const path = recapRoutePath(activity.polyline);
  const Icon = categorySettings[activity.sport].icon;
  const color = recapColor(activity.sport);
  return (
    <span
      aria-hidden="true"
      className="flex size-[4.5rem] shrink-0 items-center justify-center rounded-xl bg-white/8 short:size-14"
    >
      {path ? (
        <svg viewBox="0 0 100 100" className="size-[86%]">
          <motion.path
            d={path}
            fill="none"
            stroke={color}
            strokeWidth={3.5}
            strokeLinejoin="round"
            strokeLinecap="round"
            initial={reduced ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ delay, duration: 1.8, ease: 'easeInOut' }}
          />
        </svg>
      ) : (
        <Icon className="size-7" style={{ color }} />
      )}
    </span>
  );
}

export function StandoutsCard({
  standouts,
  units,
  onOpenActivity,
}: RecapCardProps) {
  const { formatWithUnit } = statsFormat(units);
  return (
    <div className="my-auto">
      <Rise className="text-3xl font-bold tracking-tight text-balance">
        The ones that stood out
      </Rise>
      <ul className="mt-6 grid gap-2.5 short:mt-3 short:grid-cols-2">
        {standouts.map(({ activity, kinds }, index) => {
          const delay = 0.4 + index * 0.7;
          const id = activity.id;
          const open =
            onOpenActivity && id !== undefined
              ? () => onOpenActivity(id)
              : undefined;
          const content = (
            <>
              <RouteThumbnail activity={activity} delay={delay + 0.3} />
              <span className="min-w-0 flex-1">
                <span
                  className="block text-xs font-medium"
                  style={{ color: recapColor(activity.sport) }}
                >
                  {standoutTitle(kinds)}
                </span>
                <span className="mt-0.5 block truncate font-semibold">
                  {activity.name ?? 'Untitled activity'}
                </span>
                <span className="mt-0.5 block text-sm text-white/65">
                  {kinds
                    .map((kind) =>
                      kind === 'kudos'
                        ? `${(activity.kudos ?? 0).toLocaleString('en')} kudos`
                        : formatWithUnit(
                            kind === 'distance'
                              ? (activity.distance ?? 0) / 1000
                              : kind === 'time'
                                ? (activity.moving_time ?? 0) / 3600
                                : (activity.total_elevation_gain ?? 0),
                            kind,
                          ),
                    )
                    .join(', ')}
                  {' on '}
                  {dayMonth(dayOf(activity.start_date_local))}
                </span>
              </span>
            </>
          );
          const row = 'flex w-full items-center gap-3.5 rounded-2xl text-left';
          return (
            <li key={id ?? index} className="min-w-0">
              <Rise delay={delay}>
                {open ? (
                  <button
                    type="button"
                    onClick={open}
                    className={`${row} -mx-2 w-[calc(100%+1rem)] p-2 hover:bg-white/8 focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:outline-hidden`}
                  >
                    {content}
                    <ChevronRight
                      aria-hidden="true"
                      className="size-4 shrink-0 text-white/50"
                    />
                  </button>
                ) : (
                  <div className={`${row} py-2`}>{content}</div>
                )}
              </Rise>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const kindNames: Record<PlaceKind, [one: string, other: string]> = {
  peak: ['peak', 'peaks'],
  pass: ['pass', 'passes'],
  hut: ['hut', 'huts'],
};
const kindOrder: PlaceKind[] = ['peak', 'pass', 'hut'];

function kindCounts({ places }: RecapPlaces) {
  return kindOrder.flatMap((kind) => {
    const count = places.filter((place) => place.kind === kind).length;
    return count ? [{ kind, count }] : [];
  });
}

/** The year's highest places as one ridge, tallest in the middle. */
function Ridge({ places, paused }: { places: RecapPlaces; paused: boolean }) {
  const top = places.places.filter(({ elevationM }) => elevationM).slice(0, 9);
  if (top.length < 3) return null;
  const heights = top.map(({ elevationM }) => elevationM!);
  const low = Math.min(...heights);
  const range = Math.max(heights[0]! - low, 1);
  const middle = (top.length - 1) / 2;
  const step = 520 / top.length;
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 600 200"
      className="mt-6 block w-full short:mt-0 short:w-2/5"
      style={playState(paused)}
    >
      {top
        .map((place, rank) => ({
          place,
          rank,
          // Alternate right and left of the highest one.
          slot:
            Math.floor(middle) +
            (rank % 2 ? Math.ceil(rank / 2) : -Math.ceil(rank / 2)),
        }))
        .reverse()
        .map(({ place, rank, slot }) => {
          const height = 80 + ((place.elevationM! - low) / range) * 110;
          const center =
            40 +
            step * ((((slot % top.length) + top.length) % top.length) + 0.5);
          const half = height * 0.72;
          return (
            <path
              key={place.id}
              className="recap-grow"
              d={`M${center - half},200L${center},${200 - height}L${center + half},200Z`}
              fill={rank === 0 ? accent : '#5b7088'}
              fillOpacity={rank === 0 ? 0.95 : 0.4}
              stroke="#0b1016"
              strokeWidth={2}
              style={{ animationDelay: `${300 + (top.length - rank) * 130}ms` }}
            />
          );
        })}
    </svg>
  );
}

function PlaceIcon({ kind }: { kind: PlaceKind }) {
  const symbol = PLACE_SYMBOLS[kind];
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${symbol.width} ${symbol.height}`}
      className="size-5 shrink-0 fill-current text-white/60"
    >
      <path d={symbol.path} />
    </svg>
  );
}

// A no-break space keeps the unit on the number's line.
const elevationText = (metres: number, units: UnitSystem) =>
  statsFormat(units).formatWithUnit(metres, 'elevation').replace(' ', '\u00a0');

export function PlacesCard({ places, units, paused }: RecapCardProps) {
  if (!places) return null;
  const [lead, ...others] = kindCounts(places);
  const { firstVisits } = places;
  return (
    <div className="my-auto">
      <Rise className="text-xl font-medium text-white/70">You passed</Rise>
      <Rise
        delay={0.1}
        className="mt-1 text-[clamp(3rem,min(16cqw,16svh),6.5rem)] leading-none font-bold tracking-tighter"
      >
        <CountUp
          value={lead!.count}
          metric="count"
          units={units}
          paused={paused}
        />{' '}
        {kindNames[lead!.kind][lead!.count === 1 ? 0 : 1]}
      </Rise>
      <Rise delay={0.3} className="mt-3 text-lg text-white/80">
        {others.length > 0 &&
          `And ${others.map(({ kind, count }) => plural(count, ...kindNames[kind])).join(' and ')}. `}
        {firstVisits !== null &&
          firstVisits > 0 &&
          `${plural(firstVisits, 'place', 'places')} for the first time on record.`}
      </Rise>
      <div className="short:mt-3 short:flex short:items-center short:gap-10">
        <Ridge places={places} paused={paused} />
        <ol className="mt-6 space-y-3 short:mt-0 short:flex-1 short:space-y-1.5">
          {places.places.slice(0, 4).map((place, index) => (
            <li key={place.id}>
              <Rise
                delay={1.6 + index * 0.25}
                className="flex items-center gap-3"
              >
                <PlaceIcon kind={place.kind} />
                <span className="min-w-0 truncate font-semibold">
                  {place.name}
                </span>
                {place.visits > 1 && (
                  <span className="shrink-0 text-sm text-white/65">
                    {place.visits} visits
                  </span>
                )}
                {place.elevationM !== null && (
                  <span className="ml-auto shrink-0 tabular-nums">
                    {elevationText(place.elevationM, units)}
                  </span>
                )}
              </Rise>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

export function SummaryCard({
  recap,
  routes,
  sports,
  peak,
  places,
  units,
  paused,
}: RecapCardProps) {
  const { formatWithUnit } = statsFormat(units);
  const { totals, longestStreak } = recap;
  const highest = places?.places[0];
  const facts: [label: string, value: ReactNode][] = [];
  for (const metric of ['distance', 'elevation', 'time'] as const)
    if (totals[metric] > 0)
      facts.push([
        { distance: 'Distance', elevation: 'Climbing', time: 'Moving time' }[
          metric
        ],
        formatWithUnit(totals[metric], metric),
      ]);
  facts.push(['Active days', recap.days.size]);
  if (longestStreak && longestStreak.days > 1)
    facts.push(['Longest streak', `${longestStreak.days} days`]);
  if (sports[0])
    facts.push(['Top sport', categorySettings[sports[0].sport].name]);
  if (peak)
    facts.push([
      'Biggest month',
      month(monthStart(recap.year, peak.biggestMonth.month), 'long'),
    ]);
  if (highest?.elevationM)
    facts.push([
      'Highest place',
      `${highest.name}, ${elevationText(highest.elevationM, units)}`,
    ]);
  return (
    <>
      {routes && (
        <div aria-hidden="true" className="absolute inset-0 opacity-45">
          <RouteCanvas recap={recap} map={routes} paused={paused} still />
        </div>
      )}
      <div className="absolute inset-0 bg-linear-to-t from-[#0b1016] from-45% to-[#0b1016]/30" />
      <div className="relative mt-auto short:my-auto">
        <Rise className="text-xl font-medium text-white/80">
          {recap.complete ? 'That was your' : 'So far, that is your'}
        </Rise>
        <Rise
          delay={0.1}
          className="text-[clamp(4rem,min(24cqw,20svh),10rem)] leading-[0.9] font-bold tracking-tighter"
        >
          {recap.year}
        </Rise>
        <dl className="mt-7 grid grid-cols-2 gap-x-5 gap-y-5 short:mt-3 short:grid-cols-4 short:gap-y-3">
          {facts.map(([label, value], index) => (
            <Rise key={label} delay={0.4 + index * 0.12} className="min-w-0">
              <dt className="text-sm text-white/65">{label}</dt>
              <dd className="text-xl leading-tight font-semibold tracking-tight wrap-break-word">
                {value}
              </dd>
            </Rise>
          ))}
        </dl>
      </div>
    </>
  );
}
