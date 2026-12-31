'use client';

import { type ReactNode, useState } from 'react';

import { statsFormat } from '~/components/stats/tiles/format';
import { dateFormatter } from '~/lib/presentation/formatters';
import { type VisitedCountries } from '~/lib/stats/countries';
import {
  type RecapActivity,
  type RecapPeak,
  type RecapPlaces,
  type RecapSport,
  type RecapStandout,
  type YearRecap,
} from '~/lib/stats/recap';
import { type RecapRouteMap } from '~/lib/stats/recap-routes';
import { dateOfDay } from '~/lib/stats/tile-series';
import { type UnitSystem } from '~/lib/units';
import { cn } from '~/lib/utils';
import { type StatsMetric } from '~/settings/stats-tiles.generated';

import { useTimeline } from './timeline';

/** Everything the cards tell, computed once per year. */
export type RecapStory = {
  recap: YearRecap;
  routes: RecapRouteMap | null;
  sports: RecapSport[];
  peak: RecapPeak | null;
  standouts: RecapStandout<StoryActivity>[];
  places: RecapPlaces | null;
  countries: VisitedCountries;
};
export type StoryActivity = RecapActivity & { polyline: string | null };

export type RecapCardProps = RecapStory & {
  units: UnitSystem;
  paused: boolean;
  onOpenActivity?: (id: number) => void;
};

export const month = (day: number, style: 'long' | 'short' | 'narrow') =>
  dateFormatter('en', { month: style, timeZone: 'UTC' }).format(dateOfDay(day));
export const dayMonth = (day: number) =>
  dateFormatter('en', {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(dateOfDay(day));
/** Slides in after `delay` seconds; pauses and Reduce Motion are in the CSS. */
export function Rise({
  delay = 0,
  className,
  children,
}: {
  delay?: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn('recap-rise', className)}
      style={{ animationDelay: `${delay}s` }}
    >
      {children}
    </div>
  );
}

const easeOut = (value: number) => 1 - (1 - value) ** 4;

export function CountUp({
  value,
  metric,
  units,
  paused,
}: {
  value: number;
  metric: StatsMetric;
  units: UnitSystem;
  paused: boolean;
}) {
  // The library can change after the count has finished, so keep the progress
  // and not the number.
  const [progress, setProgress] = useState(0);
  useTimeline(1800, paused, setProgress);
  const shown = value * easeOut(progress);
  const { formatMetric } = statsFormat(units);
  // Above 10 hours the unit drops its decimal; keep that choice while counting.
  const final = formatMetric(value, metric);
  const text =
    metric === 'time' && shown < 10 && value >= 10
      ? String(Math.round(shown))
      : formatMetric(shown, metric);
  return (
    <>
      <span aria-hidden="true">{shown === value ? final : text}</span>
      <span className="sr-only">{final}</span>
    </>
  );
}
