'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';

import { PoweredByStrava } from '~/components/powered-by-strava';
import { statsFormat } from '~/components/stats/tiles/format';
import type { SharedRecapStats } from '~/contracts/share/recap';
import { useDisplayUnits } from '~/hooks/use-display-preferences';
import { MARKETING_PATH } from '~/lib/legal';
import { dateFormatter, numberFormatter } from '~/lib/presentation/formatters';
import { message } from '~/lib/presentation/messages';
import { METRES_PER_MILE } from '~/lib/units';

/** The recap's dark stage as a page of its own, without the app around it. */
export function RecapPage({ children }: { children: ReactNode }) {
  return (
    <main className="dark min-h-dvh bg-[#0b1016] text-white">
      <div className="mx-auto flex min-h-dvh max-w-xl flex-col gap-10 px-5 pt-[max(2.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {children}
        <footer className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-white/15 pt-5 text-sm">
          <Link
            href={MARKETING_PATH}
            className="rounded-sm font-semibold focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:outline-hidden"
          >
            ActivityMap
          </Link>
          <PoweredByStrava />
        </footer>
      </div>
    </main>
  );
}

export const recapButton =
  'inline-flex min-h-12 items-center justify-center rounded-full bg-[#FFCA3A] px-6 font-semibold text-black hover:bg-[#ffd55f] focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b1016] focus-visible:outline-hidden';
export const recapLink =
  'rounded-sm underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:outline-hidden';

export function RecapSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-4">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

type RecapFact = {
  label: string;
  /** Undefined when there is nothing to show or compare. */
  of: (stats: SharedRecapStats) => number | undefined;
  format: (value: number) => string;
};

/** Miles need a decimal: whole ones would be coarser than the kilometres that
 * the page's data holds, and the preview must not show less than it does. */
const miles = (km: number) =>
  `${numberFormatter('en', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format((km * 1000) / METRES_PER_MILE)} mi`;

/** The totals as the page, its preview and the comparison all show them. */
export function useRecapFacts(): {
  facts: RecapFact[];
  formatHours: (hours: number) => string;
} {
  const units = useDisplayUnits();
  const { formatWithUnit, formatMetric } = statsFormat(units);
  const formatHours = (value: number) => formatWithUnit(value, 'time');
  return {
    formatHours,
    facts: [
      {
        label: message('stats.recap.summary.distance'),
        of: (stats) => stats.distance,
        format: (value) =>
          units === 'imperial'
            ? miles(value)
            : formatWithUnit(value, 'distance'),
      },
      {
        label: message('stats.recap.summary.elevation'),
        of: (stats) => stats.elevation,
        format: (value) => formatWithUnit(value, 'elevation'),
      },
      {
        label: message('sharing.recap.page.time'),
        of: (stats) => stats.time,
        format: formatHours,
      },
      {
        label: message('sharing.recap.page.activities'),
        of: (stats) => stats.count,
        format: (value) => formatMetric(value, 'count'),
      },
      {
        label: message('stats.recap.summary.activeDays'),
        of: (stats) => stats.active_days,
        format: String,
      },
      {
        label: message('stats.recap.summary.longestStreak'),
        of: (stats) => stats.longest_streak,
        format: (count) => message('sharing.recap.page.streakDays', { count }),
      },
      {
        label: message('stats.tile.countries'),
        of: ({ countries }) => (countries === 0 ? undefined : countries),
        format: String,
      },
    ],
  };
}

export const monthText = (index: number, style: 'long' | 'short' | 'narrow') =>
  dateFormatter('en', { month: style, timeZone: 'UTC' }).format(
    new Date(Date.UTC(2024, index, 1)),
  );

/** Moving time per month; two series stand side by side on one scale. */
export function MonthBars({
  series,
  format,
}: {
  series: { label?: string; color: string; months: number[] }[];
  format: (hours: number) => string;
}) {
  const highest = Math.max(...series.flatMap(({ months }) => months)) || 1;
  return (
    <ol className="grid grid-cols-12 gap-1.5">
      {Array.from({ length: 12 }, (_, month) => (
        <li key={month}>
          <div aria-hidden="true" className="flex h-32 items-end gap-0.5">
            {series.map(({ color, months }) => (
              <span
                key={color}
                className="min-h-0.5 flex-1 rounded-t-sm"
                style={{
                  height: `${(months[month]! / highest) * 100}%`,
                  backgroundColor: color,
                }}
              />
            ))}
          </div>
          <span
            aria-hidden="true"
            className="mt-1.5 block text-center text-xs text-white/65"
          >
            {monthText(month, 'narrow')}
          </span>
          <span className="sr-only">
            {message('sharing.recap.page.monthValue', {
              month: monthText(month, 'long'),
              value: series
                .map(({ label, months }) =>
                  label
                    ? `${label} ${format(months[month]!)}`
                    : format(months[month]!),
                )
                .join(', '),
            })}
          </span>
        </li>
      ))}
    </ol>
  );
}
