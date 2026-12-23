'use client';

import { Play, Sparkles, X } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';

import { type Activity } from '~/lib/activity';
import { openRecap } from '~/lib/browsing-history';
import { message } from '~/lib/presentation/messages';
import { recapSeason } from '~/lib/stats/recap';
import { dayOf } from '~/lib/stats/tile-data';
import { localToday } from '~/lib/stats/tile-series';
import { browsing } from '~/store/browsing';

export type RecapEntry = { banner: ReactNode; button: ReactNode };

function startRecap(year: number) {
  browsing.setState(({ values }) => ({
    values: { ...values, 'stats:recapCard': null },
  }));
  openRecap(year);
}

const dismissedKey = 'activitymap.recap-dismissed';
function dismissedYear(): number | null {
  try {
    return Number(localStorage.getItem(dismissedKey)) || null;
  } catch {
    return null;
  }
}

/** How the dashboard offers the recap: a year-round button beside "This
 * year", and a dismissible banner while the recap is in season. */
export function useRecapEntry(
  activities: readonly Activity[] | undefined,
  reportingDay?: number,
): RecapEntry | null {
  const [localDay] = useState(localToday);
  const today = reportingDay ?? localDay;
  const { year, promoted } = recapSeason(today);
  const [dismissed, setDismissed] = useState(dismissedYear);
  const count = useMemo(
    () =>
      (activities ?? []).filter((activity) => {
        const start = new Date(activity.start_date_local);
        return start.getUTCFullYear() === year && dayOf(start) <= today;
      }).length,
    [activities, year, today],
  );
  return useMemo(() => {
    if (count === 0) return null;
    const title = message('stats.recap.entry.title', { year: String(year) });
    return {
      button: (
        <button
          type="button"
          data-recap-button
          onClick={() => startRecap(year)}
          className="flex min-h-8 items-center gap-1.5 rounded-full border bg-card px-3 text-xs font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden pointer-coarse:min-h-11"
        >
          <Play aria-hidden="true" className="size-3 fill-current" />
          {title}
        </button>
      ),
      banner:
        promoted && dismissed !== year ? (
          <section
            aria-label={title}
            className="relative flex items-center gap-1 overflow-hidden rounded-lg bg-[#0b1016] text-white"
          >
            <button
              type="button"
              onClick={() => startRecap(year)}
              className="group flex min-w-0 flex-1 items-center gap-3 px-4 py-3.5 text-left focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-hidden focus-visible:ring-inset"
            >
              <Sparkles
                aria-hidden="true"
                className="size-5 shrink-0 text-[#FFCA3A]"
              />
              <span className="min-w-0">
                <span className="block text-sm font-semibold">
                  {message(
                    new Date(today * 86_400_000).getUTCFullYear() === year
                      ? 'stats.recap.entry.soFar'
                      : 'stats.recap.entry.ready',
                    { year: String(year) },
                  )}
                </span>
                <span className="block text-xs text-white/70">
                  {message('stats.recap.entry.detail', { count })}
                </span>
              </span>
              <span className="ml-auto flex shrink-0 items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-black transition-transform group-hover:scale-105 motion-reduce:transition-none">
                <Play aria-hidden="true" className="size-3 fill-current" />
                {message('stats.recap.entry.play')}
              </span>
            </button>
            <button
              type="button"
              aria-label={message('stats.recap.entry.hide', {
                year: String(year),
              })}
              onClick={() => {
                setDismissed(year);
                try {
                  localStorage.setItem(dismissedKey, String(year));
                } catch {
                  /* Hidden for this session when storage is unavailable. */
                }
              }}
              className="mr-1 flex size-11 shrink-0 items-center justify-center rounded-md text-white/60 hover:text-white focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-hidden"
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          </section>
        ) : null,
    };
  }, [count, dismissed, promoted, today, year]);
}
