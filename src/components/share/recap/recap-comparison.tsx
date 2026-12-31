'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { AppDialogContent } from '~/components/app-dialog';
import { Dialog, DialogTrigger } from '~/components/ui/dialog';
import type { SharedRecapStats } from '~/contracts/share/recap';
import { message } from '~/lib/presentation/messages';
import { sportCategoryIDs } from '~/lib/presentation/sports';
import { categorySettings } from '~/settings/category';
import { statsRecap } from '~/settings/stats-recap.generated';

import {
  MonthBars,
  RecapPage,
  RecapSection,
  recapButton,
  recapLink,
  useRecapFacts,
} from './parts';
import { RecapShareDialog } from './recap-share-dialog';

const colors = { you: '#7CC4FF', them: statsRecap.colors.accent };
const REFRESH_MS = 10_000;

export function BackToStats({ href }: { href: string }) {
  return (
    <a href={href} className={`${recapLink} self-start text-sm`}>
      {message('sharing.recap.compare.backToStats')}
    </a>
  );
}

/** A comparison with nothing to show: still importing, or one's own link. */
export function RecapCompareNotice({
  year,
  text,
  sharedHref,
  waiting = false,
}: {
  year: number;
  text: string;
  sharedHref: string;
  /** Looks again by itself while the visitor's import runs. */
  waiting?: boolean;
}) {
  const router = useRouter();
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) router.refresh();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [router, waiting]);
  return (
    <RecapPage>
      <h1 className="text-4xl font-bold tracking-tight">
        {message('sharing.recap.compare.title', { year: String(year) })}
      </h1>
      <p role={waiting ? 'status' : undefined} className="text-lg">
        {text}
      </p>
      <BackToStats href={sharedHref} />
    </RecapPage>
  );
}

/** Both years by the same rules. Only the signed-in visitor sees this. */
export function RecapComparison({
  theirs,
  mine,
  name,
  sharedHref,
}: {
  theirs: SharedRecapStats;
  mine: SharedRecapStats;
  name: string | null;
  sharedHref: string;
}) {
  const { facts, formatHours } = useRecapFacts();
  const you = message('sharing.recap.compare.you');
  const them = name ?? message('sharing.recap.compare.them');
  const percent = (stats: SharedRecapStats, id: string) =>
    stats.sports.find(({ sport }) => sport === id)?.percent ?? 0;
  const sports = sportCategoryIDs.filter(
    (id) => percent(mine, id) + percent(theirs, id) > 0,
  );
  return (
    <RecapPage>
      <h1 className="text-4xl font-bold tracking-tight">
        {message('sharing.recap.compare.title', { year: String(theirs.year) })}
        {!theirs.complete && (
          <span className="block text-xl font-medium tracking-normal text-white/65">
            {message('sharing.recap.page.soFar')}
          </span>
        )}
      </h1>
      <CompareTable
        you={you}
        them={them}
        rows={facts.flatMap(({ label, of, format }) => {
          const you = of(mine);
          const them = of(theirs);
          return you === undefined || them === undefined
            ? []
            : [{ label, you, them, format }];
        })}
      />
      <RecapSection title={message('sharing.recap.page.months')}>
        <MonthBars
          series={[
            { label: you, color: colors.you, months: mine.months },
            { label: them, color: colors.them, months: theirs.months },
          ]}
          format={formatHours}
        />
      </RecapSection>
      {sports.length > 0 && (
        <RecapSection title={message('sharing.recap.page.sports')}>
          <CompareTable
            you={you}
            them={them}
            rows={sports.map((id) => ({
              label: categorySettings[id].name,
              you: percent(mine, id),
              them: percent(theirs, id),
              format: (value) => `${value}%`,
            }))}
          />
        </RecapSection>
      )}
      <div className="space-y-3">
        <Dialog>
          <DialogTrigger className={recapButton}>
            {message('sharing.recap.compare.shareBack')}
          </DialogTrigger>
          <AppDialogContent
            closeLabel={message('sharing.close')}
            layout="sections"
          >
            <RecapShareDialog year={theirs.year} />
          </AppDialogContent>
        </Dialog>
        <p className="text-sm text-white/65">
          {message('sharing.recap.compare.private')}{' '}
          {message('sharing.recap.compare.method')}
        </p>
      </div>
      <BackToStats href={sharedHref} />
    </RecapPage>
  );
}

type CompareRow = {
  label: string;
  you: number;
  them: number;
  format: (value: number) => string;
};

function CompareTable({
  you,
  them,
  rows,
}: {
  you: string;
  them: string;
  rows: CompareRow[];
}) {
  const columns = [
    { key: 'you', title: you },
    { key: 'them', title: them },
  ] as const;
  return (
    <table className="-mx-3 w-[calc(100%+1.5rem)] table-fixed border-separate border-spacing-x-3 border-spacing-y-0">
      <thead>
        <tr>
          {columns.map(({ key, title }) => (
            <th
              key={key}
              scope="col"
              className="truncate text-left font-semibold"
              style={{ color: colors[key] }}
            >
              {title}
            </th>
          ))}
        </tr>
      </thead>
      {rows.map((row) => {
        const highest = Math.max(row.you, row.them) || 1;
        return (
          <tbody key={row.label}>
            <tr>
              <th
                scope="rowgroup"
                colSpan={2}
                className="pt-4 text-left text-sm font-normal text-white/65"
              >
                {row.label}
              </th>
            </tr>
            <tr>
              {columns.map(({ key }) => (
                <td key={key} className="align-top">
                  <span className="text-2xl font-semibold tracking-tight wrap-break-word">
                    {row.format(row[key])}
                  </span>
                  <span
                    aria-hidden="true"
                    className="mt-1 block h-1.5 rounded-full bg-white/10"
                  >
                    <span
                      className="block h-full rounded-full"
                      style={{
                        width: `${(row[key] / highest) * 100}%`,
                        backgroundColor: colors[key],
                      }}
                    />
                  </span>
                </td>
              ))}
            </tr>
          </tbody>
        );
      })}
    </table>
  );
}
