'use client';

import { ChevronRight } from 'lucide-react';
import { type ReactNode, useRef } from 'react';

import { statsFormat } from '~/components/stats/tiles/format';
import { PLACE_SYMBOLS, type PlaceKind } from '~/lib/place-symbols';
import { message } from '~/lib/presentation/messages';
import { countryFlag, regionName } from '~/lib/regions';
import { leadingAreas, recapCountriesText } from '~/lib/stats/countries';
import { type RecapPlaces } from '~/lib/stats/recap';
import { recapRoutePath } from '~/lib/stats/recap-routes';
import {
  recapNoun,
  recapPlacesText,
  recapShare,
  recapStandoutTitle,
} from '~/lib/stats/recap-text';
import { dayOf, metricValue } from '~/lib/stats/tile-data';
import { monthStart } from '~/lib/stats/tile-series';
import { type UnitSystem } from '~/lib/units';
import { categorySettings } from '~/settings/category';
import { statsRecap } from '~/settings/stats-recap.generated';

import { RouteCanvas } from './cards';
import { recapColor } from './colors';
import {
  CountUp,
  type RecapCardProps,
  Rise,
  type StoryActivity,
  dayMonth,
  month,
} from './parts';
import { useTimeline } from './timeline';

const { accent, ridge, stage } = statsRecap.colors;
const activitiesText = (count: number) =>
  message('stats.recap.noun.activities', { count });

export function SportsCard({ recap, sports, units }: RecapCardProps) {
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
          {message('stats.recap.sports.lead')}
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
                  {message('stats.recap.sports.detail', {
                    time: formatWithUnit(time, 'time'),
                    activities: activitiesText(count),
                  })}
                </span>
              </span>
              <span className="ml-auto text-2xl font-semibold tracking-tight tabular-nums">
                {recapShare(share)}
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
        {message('stats.recap.peak.lead')}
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
        {message('stats.recap.peak.detail', {
          unit: metricUnit.time,
          activities: activitiesText(biggestMonth.count),
        })}
      </Rise>
      <div className="short:mt-3 short:flex short:items-center short:gap-10">
        <Rise delay={0.4} className="mt-9 short:mt-0 short:w-3/5">
          <RollingLine {...props} />
          <p className="mt-2 text-xs text-white/60">
            {message('stats.recap.peak.chart')}
          </p>
        </Rise>
        {best30Days && (
          <Rise delay={3.4} className="mt-8 short:mt-0">
            <div className="text-sm font-medium" style={{ color: accent }}>
              {message('stats.recap.peak.best')}
            </div>
            <div className="mt-0.5 text-4xl font-semibold tracking-tight short:text-3xl">
              {formatWithUnit(best30Days.time, 'time')}
            </div>
            <div className="mt-1 text-sm text-white/65">
              {message('stats.recap.peak.bestDates', {
                from: dayMonth(best30Days.start),
                to: dayMonth(best30Days.end),
              })}
            </div>
          </Rise>
        )}
      </div>
    </div>
  );
}

function RouteThumbnail({
  activity,
  delay,
}: {
  activity: StoryActivity;
  delay: number;
}) {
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
          <path
            d={path}
            fill="none"
            stroke={color}
            strokeWidth={3.5}
            strokeLinejoin="round"
            strokeLinecap="round"
            pathLength={1}
            className="recap-draw"
            style={{ animationDelay: `${delay}s` }}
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
        {message('stats.recap.standouts.title')}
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
                  {recapStandoutTitle(kinds)}
                </span>
                <span className="mt-0.5 block truncate font-semibold">
                  {activity.name ?? message('stats.recap.standouts.untitled')}
                </span>
                <span className="mt-0.5 block text-sm text-white/65">
                  {message('stats.recap.standouts.detail', {
                    values: kinds
                      .map((kind) =>
                        kind === 'kudos'
                          ? message('stats.recap.standouts.kudosValue', {
                              count: activity.kudos ?? 0,
                            })
                          : formatWithUnit(metricValue(activity, kind), kind),
                      )
                      .join(', '),
                    date: dayMonth(dayOf(activity.start_date_local)),
                  })}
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

/** The year's highest places as one ridge, tallest in the middle. */
function Ridge({ places }: { places: RecapPlaces }) {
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
              fill={rank === 0 ? accent : ridge}
              fillOpacity={rank === 0 ? 0.95 : 0.4}
              stroke={stage}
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
  const { kind, count, detail } = recapPlacesText(places);
  return (
    <div className="my-auto">
      <Rise className="text-xl font-medium text-white/70">
        {message('stats.recap.places.lead')}
      </Rise>
      <Rise
        delay={0.1}
        className="mt-1 text-[clamp(3rem,min(16cqw,16svh),6.5rem)] leading-none font-bold tracking-tighter"
      >
        <CountUp value={count} metric="count" units={units} paused={paused} />{' '}
        {recapNoun(kind, count)}
      </Rise>
      <Rise delay={0.3} className="mt-3 text-lg text-white/80">
        {detail}
      </Rise>
      <div className="short:mt-3 short:flex short:items-center short:gap-10">
        <Ridge places={places} />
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
                    {message('stats.recap.places.visits', {
                      count: place.visits,
                    })}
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

/** The most visited countries, or regions, and the months spent in each. */
export function CountriesCard({
  recap,
  countries,
  units,
  paused,
}: RecapCardProps) {
  const { level, areas } = leadingAreas(countries);
  const shown = areas.slice(0, 5);
  return (
    <div className="my-auto short:flex short:items-center short:gap-10">
      <div className="short:w-2/5">
        <Rise className="text-xl font-medium text-white/70">
          {message('stats.recap.countries.lead')}
        </Rise>
        <Rise
          delay={0.1}
          className="mt-1 text-[clamp(2.75rem,min(14cqw,16svh),6rem)] leading-none font-bold tracking-tighter short:text-5xl"
        >
          <CountUp
            value={areas.length}
            metric="count"
            units={units}
            paused={paused}
          />{' '}
          {recapNoun(level, areas.length)}
        </Rise>
        <Rise delay={0.3} className="mt-3 text-lg text-white/80">
          {recapCountriesText(countries)}
        </Rise>
      </div>
      <ol className="mt-8 space-y-4 short:mt-0 short:flex-1 short:space-y-2">
        {shown.map(({ code, count, months }, index) => {
          const busiest = Math.max(...months);
          return (
            <li key={code}>
              <Rise delay={0.8 + index * 0.35}>
                <div className="flex items-baseline gap-3">
                  {level === 'country' && (
                    <span aria-hidden="true">{countryFlag(code)}</span>
                  )}
                  <span className="min-w-0 truncate font-semibold">
                    {regionName(code)}
                  </span>
                  <span className="ml-auto shrink-0 text-sm text-white/65 tabular-nums">
                    {activitiesText(count)}
                  </span>
                </div>
                <div
                  aria-hidden="true"
                  className="mt-1.5 grid grid-cols-12 gap-1"
                >
                  {months.map((value, monthIndex) => (
                    <span
                      key={monthIndex}
                      className="relative h-2 rounded-[3px] bg-white/8 short:h-1.5"
                    >
                      {value > 0 && (
                        <span
                          className="recap-day absolute inset-0 rounded-[3px]"
                          style={{
                            backgroundColor: accent,
                            ['--recap-strength' as string]:
                              0.45 + 0.55 * Math.sqrt(value / busiest),
                            animationDelay: `${1000 + index * 350 + monthIndex * 90}ms`,
                          }}
                        />
                      )}
                    </span>
                  ))}
                </div>
              </Rise>
            </li>
          );
        })}
        <li aria-hidden="true">
          <Rise
            delay={0.8}
            className="grid grid-cols-12 gap-1 text-center text-[11px] leading-none text-white/60"
          >
            {Array.from({ length: 12 }, (_, index) => (
              <span key={index}>
                {month(monthStart(recap.year, index), 'narrow')}
              </span>
            ))}
          </Rise>
        </li>
      </ol>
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
        message(`stats.recap.summary.${metric}`),
        formatWithUnit(totals[metric], metric),
      ]);
  facts.push([message('stats.recap.summary.activeDays'), recap.days.size]);
  if (longestStreak && longestStreak.days > 1)
    facts.push([
      message('stats.recap.summary.longestStreak'),
      message('stats.recap.summary.streakValue', {
        count: longestStreak.days,
      }),
    ]);
  if (sports[0])
    facts.push([
      message('stats.recap.summary.topSport'),
      categorySettings[sports[0].sport].name,
    ]);
  if (peak)
    facts.push([
      message('stats.recap.summary.biggestMonth'),
      month(monthStart(recap.year, peak.biggestMonth.month), 'long'),
    ]);
  if (highest?.elevationM)
    facts.push([
      message('stats.recap.summary.highestPlace'),
      message('stats.recap.summary.placeValue', {
        name: highest.name,
        height: elevationText(highest.elevationM, units),
      }),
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
          {message(
            recap.complete
              ? 'stats.recap.summary.complete'
              : 'stats.recap.summary.soFar',
          )}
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
