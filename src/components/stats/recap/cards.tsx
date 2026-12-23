'use client';

import { useEffect, useRef, useState } from 'react';

import { percentChange, statsFormat } from '~/components/stats/tiles/format';
import { type YearRecap } from '~/lib/stats/recap';
import { type RecapRouteMap } from '~/lib/stats/recap-routes';
import { sportOrder } from '~/lib/stats/tile-data';
import { monthStart } from '~/lib/stats/tile-series';
import { categorySettings } from '~/settings/category';
import { type StatsMetric } from '~/settings/stats-tiles.generated';

import { recapColor } from './colors';
import {
  CountUp,
  type RecapCardProps,
  Rise,
  dayMonth,
  month,
  plural,
} from './parts';
import { useTimeline } from './timeline';

const routeDrawing = 6500;

/** `still` shows the finished map at once, as a backdrop. */
export function RouteCanvas({
  recap,
  map,
  paused,
  still = false,
}: {
  recap: YearRecap;
  map: RecapRouteMap;
  paused: boolean;
  still?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const progress = useRef(still ? 1 : 0);
  const draw = useRef<((progress: number) => void) | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const layout = () => {
      const { clientWidth: width, clientHeight: height } = canvas;
      if (!width || !height) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      context.scale(ratio, ratio);
      // Repeated routes build up to their full sport color.
      context.globalAlpha = map.routes.length > 150 ? 0.45 : 0.7;
      context.lineWidth = 1.6;
      context.lineJoin = 'round';

      const { minX, minY, maxX, maxY } = map.bounds;
      const margin = Math.min(width, height) * 0.08;
      // The title sits on the lower part of the card.
      const usable = height * 0.66;
      const scale = Math.min(
        (width - 2 * margin) / Math.max(maxX - minX, 1e-6),
        (usable - 2 * margin) / Math.max(maxY - minY, 1e-6),
      );
      const x = (value: number) =>
        width / 2 + (value - (minX + maxX) / 2) * scale;
      const y = (value: number) =>
        usable / 2 + margin / 2 + (value - (minY + maxY) / 2) * scale;
      const span = Math.max(recap.last - recap.first, 1);
      const drawn = map.routes.map(() => 0);
      // Only the new part of each line is painted, so a frame stays cheap
      // however many routes are already on screen.
      draw.current = (now) => {
        map.routes.forEach((route, index) => {
          const start = ((route.day - recap.first) / span) * 0.8;
          const part = Math.max(0, Math.min((now - start) / 0.2, 1));
          const end = Math.floor(part * (route.points.length - 1));
          const from = drawn[index]!;
          if (end <= from) return;
          context.strokeStyle = recapColor(route.sport);
          context.beginPath();
          for (let point = from; point <= end; point += 1) {
            const [pointX, pointY] = route.points[point]!;
            if (point === from) context.moveTo(x(pointX), y(pointY));
            else context.lineTo(x(pointX), y(pointY));
          }
          context.stroke();
          drawn[index] = end;
        });
      };
      draw.current(progress.current);
    };
    const observer = new ResizeObserver(layout);
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      draw.current = null;
    };
  }, [map, recap]);

  useTimeline(routeDrawing, paused || still, (now) => {
    progress.current = now;
    draw.current?.(now);
  });
  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="absolute inset-0 size-full mask-t-from-88%"
    />
  );
}

function MonthTicker({
  recap,
  paused,
}: Pick<RecapCardProps, 'recap' | 'paused'>) {
  const [day, setDay] = useState(recap.first);
  useTimeline(routeDrawing * 0.85, paused, (now) =>
    setDay(Math.round(recap.first + now * (recap.last - recap.first))),
  );
  return <span aria-hidden="true">{month(day, 'long')}</span>;
}

export function OpeningCard({ recap, routes, paused }: RecapCardProps) {
  return (
    <>
      {routes && <RouteCanvas recap={recap} map={routes} paused={paused} />}
      <div className="absolute inset-x-0 bottom-0 h-3/5 bg-linear-to-t from-[#0b1016] via-[#0b1016]/80 to-transparent" />
      <div className="relative mt-auto">
        <Rise className="text-sm font-medium tracking-wide text-white/70">
          {routes ? (
            <MonthTicker recap={recap} paused={paused} />
          ) : (
            'Your year in activities'
          )}
        </Rise>
        <Rise
          delay={0.15}
          className="text-[clamp(5rem,min(30cqw,26svh),13rem)] leading-[0.85] font-bold tracking-tighter"
        >
          {recap.year}
        </Rise>
        <Rise delay={0.5} className="mt-5 text-xl font-medium text-balance">
          {plural(recap.totals.count, 'activity', 'activities')}
          {recap.complete ? '.' : ' so far.'}
          {routes && ' This is where they took you.'}
        </Rise>
        {routes && routes.elsewhere > 0 && (
          <Rise delay={0.9} className="mt-1.5 text-sm text-white/65">
            Plus {plural(routes.elsewhere, 'route', 'routes')} further afield
          </Rise>
        )}
      </div>
    </>
  );
}

function Change({ recap, metric }: { recap: YearRecap; metric: StatsMetric }) {
  if (!recap.previous) return null;
  const change = percentChange(recap.totals[metric], recap.previous[metric]);
  if (change === null) return null;
  const rounded = Math.round(change);
  return (
    <span className="block text-sm text-white/65">
      {rounded === 0
        ? 'Same as'
        : `${Math.abs(rounded)}% ${rounded > 0 ? 'more' : 'less'} than`}{' '}
      {recap.complete ? recap.year - 1 : `at this point in ${recap.year - 1}`}
    </span>
  );
}

function comparisonFact({ totals }: YearRecap): string | null {
  const everest = totals.elevation / 8849;
  if (everest >= 1)
    return `You climbed Everest from sea level ${everest.toFixed(1)} times.`;
  const earth = (totals.distance / 40_075) * 100;
  if (earth >= 1)
    return `That is ${Math.round(earth)}% of the way around the Earth.`;
  return null;
}

export function TotalsCard({ recap, units, paused }: RecapCardProps) {
  const { metricUnit } = statsFormat(units);
  // A year of, say, gym sessions has no distance; lead with what it does have.
  const metrics = (['distance', 'elevation', 'time', 'count'] as const).filter(
    (metric) => recap.totals[metric] > 0,
  );
  const [lead, ...rest] = metrics;
  const fact = comparisonFact(recap);
  const lines = {
    distance: 'You covered',
    elevation: 'You climbed',
    time: 'You were moving for',
    count: 'You recorded',
  };
  return (
    <div className="my-auto">
      <Rise className="text-xl font-medium text-white/70">
        {lines[lead ?? 'count']}
      </Rise>
      <Rise
        delay={0.1}
        className="mt-1 text-[clamp(3.5rem,min(21cqw,17svh),8.5rem)] leading-none font-bold tracking-tighter tabular-nums"
      >
        <CountUp
          value={recap.totals[lead ?? 'count']}
          metric={lead ?? 'count'}
          units={units}
          paused={paused}
        />
        <span className="ml-2 text-[0.35em] font-semibold tracking-normal text-[#FFCA3A]">
          {metricUnit[lead ?? 'count']}
        </span>
      </Rise>
      <Rise delay={0.2} className="mt-2">
        <Change recap={recap} metric={lead ?? 'count'} />
      </Rise>
      <dl className="mt-9 grid gap-5 short:mt-3 short:grid-cols-3">
        {rest.map((metric, index) => (
          <Rise key={metric} delay={0.5 + index * 0.25}>
            <dt className="text-sm text-white/65">{lines[metric]}</dt>
            <dd>
              <span className="text-4xl font-semibold tracking-tight tabular-nums">
                <CountUp
                  value={recap.totals[metric]}
                  metric={metric}
                  units={units}
                  paused={paused}
                />
                <span className="ml-1.5 text-lg font-medium text-white/70">
                  {metric === 'count' && recap.totals.count === 1
                    ? 'activity'
                    : metricUnit[metric]}
                </span>
              </span>
              <Change recap={recap} metric={metric} />
            </dd>
          </Rise>
        ))}
      </dl>
      {fact && (
        <Rise
          delay={2}
          className="mt-9 text-lg font-medium text-balance short:mt-2 short:text-base"
        >
          {fact}
        </Rise>
      )}
    </div>
  );
}

export function RhythmCard({ recap, paused }: RecapCardProps) {
  const streak = recap.longestStreak;
  const sports = sportOrder.filter((sport) =>
    [...recap.days.values()].some((day) => day.sport === sport),
  );
  const longest = Math.max(
    ...[...recap.days.values()].map(({ time }) => time),
    0,
  );
  const span = Math.max(recap.last - recap.first, 1);
  return (
    <div className="my-auto">
      <Rise className="text-3xl font-bold tracking-tight text-balance">
        You were active on {plural(recap.days.size, 'day', 'days')}
        {recap.complete ? '.' : ' so far.'}
      </Rise>
      <div className="short:mt-4 short:flex short:items-center short:gap-8">
        <div
          aria-hidden="true"
          className="mt-7 grid grid-cols-[1.25rem_repeat(31,minmax(0,1fr))] items-center gap-[clamp(1.5px,0.5cqw,4px)] short:mt-0 short:w-[105svh] short:shrink-0"
          style={{ '--recap-play': paused ? 'paused' : 'running' } as never}
        >
          {Array.from({ length: 12 }, (_, monthIndex) => {
            const start = monthStart(recap.year, monthIndex);
            const end = monthStart(recap.year, monthIndex + 1);
            return [
              <span
                key={`month-${monthIndex}`}
                className="text-[11px] leading-none text-white/60"
              >
                {month(start, 'narrow')}
              </span>,
              ...Array.from({ length: 31 }, (_, date) => {
                const day = start + date;
                if (day >= end) return <span key={day} />;
                const active = recap.days.get(day);
                return (
                  <span
                    key={day}
                    className="relative aspect-square rounded-[25%] bg-white/8"
                    style={{ opacity: day > recap.last ? 0.4 : 1 }}
                  >
                    {active && (
                      <span
                        className="recap-day absolute inset-0 rounded-[25%]"
                        style={{
                          backgroundColor: recapColor(active.sport),
                          // Longer days are stronger; short ones stay visible.
                          ['--recap-strength' as string]:
                            0.65 +
                            0.35 *
                              Math.sqrt(longest ? active.time / longest : 1),
                          animationDelay: `${300 + ((day - recap.first) / span) * 4200}ms`,
                        }}
                      />
                    )}
                  </span>
                );
              }),
            ];
          })}
        </div>
        <div>
          <Rise
            delay={0.4}
            className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-white/70"
          >
            {sports.map((sport) => (
              <span key={sport} className="flex items-center gap-1.5">
                <span
                  className="size-2.5 rounded-[3px]"
                  style={{ backgroundColor: recapColor(sport) }}
                />
                {categorySettings[sport].name}
              </span>
            ))}
          </Rise>
          {streak && streak.days > 1 && (
            <Rise delay={4.6} className="mt-8">
              <div className="text-4xl font-semibold tracking-tight">
                {streak.days} days in a row
              </div>
              <div className="mt-1 text-sm text-white/65">
                Your longest streak, {dayMonth(streak.start)} to{' '}
                {dayMonth(streak.end)}
              </div>
            </Rise>
          )}
        </div>
      </div>
    </div>
  );
}
