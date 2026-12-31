'use client';

import { recapColor } from '~/components/stats/recap/colors';
import type { SharedRecapStats } from '~/contracts/share/recap';
import { message } from '~/lib/presentation/messages';
import { categorySettings } from '~/settings/category';
import { statsRecap } from '~/settings/stats-recap.generated';

import {
  MonthBars,
  RecapPage,
  RecapSection,
  recapButton,
  useRecapFacts,
} from './parts';

/** What a yearly stats link shows: totals, and the way to compare them. */
export function SharedRecap({
  stats,
  name,
  expiresAt,
  compareHref,
}: {
  stats: SharedRecapStats;
  name: string | null;
  expiresAt: string;
  compareHref: string;
}) {
  const { facts, formatHours } = useRecapFacts();
  return (
    <RecapPage>
      <h1>
        <span className="block text-xl font-medium text-white/80">
          {name
            ? message('sharing.recap.page.named', { name })
            : message('sharing.recap.page.unnamed')}
        </span>
        <span className="block text-8xl leading-none font-bold tracking-tighter">
          {stats.year}
        </span>
        {!stats.complete && (
          <span className="mt-1 block text-xl font-medium text-white/65">
            {message('sharing.recap.page.soFar')}
          </span>
        )}
      </h1>
      <dl className="grid grid-cols-2 gap-x-5 gap-y-6">
        {facts.map(({ label, of, format }) => {
          const value = of(stats);
          return (
            value !== undefined && (
              <div key={label} className="min-w-0">
                <dt className="text-sm text-white/65">{label}</dt>
                <dd className="text-3xl leading-tight font-semibold tracking-tight wrap-break-word">
                  {format(value)}
                </dd>
              </div>
            )
          );
        })}
      </dl>
      {stats.sports.length > 0 && (
        <RecapSection title={message('sharing.recap.page.sports')}>
          <ul className="space-y-3">
            {stats.sports.map(({ sport, percent }) => (
              <li key={sport}>
                <div className="flex justify-between gap-3">
                  <span>{categorySettings[sport].name}</span>
                  <span className="tabular-nums">{percent}%</span>
                </div>
                <div className="mt-1.5 h-2 rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${percent}%`,
                      backgroundColor: recapColor(sport),
                    }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </RecapSection>
      )}
      <RecapSection title={message('sharing.recap.page.months')}>
        <MonthBars
          series={[{ color: statsRecap.colors.accent, months: stats.months }]}
          format={formatHours}
        />
      </RecapSection>
      <div className="space-y-3">
        {/* A full load: the comparison needs the session on the server. */}
        <a href={compareHref} className={recapButton}>
          {message('sharing.recap.compare.button')}
        </a>
        <p className="text-sm text-white/65">
          {message('sharing.recap.compare.buttonHint')}
        </p>
      </div>
      <p className="text-sm text-white/65">
        {message('sharing.recap.page.statsOnly')}{' '}
        {/* The reader's own time zone, which the server does not know. */}
        <span suppressHydrationWarning>
          {message('sharing.recap.page.expires', {
            date: new Date(expiresAt).toLocaleDateString('en', {
              dateStyle: 'medium',
            }),
          })}
        </span>
      </p>
    </RecapPage>
  );
}
