import { SharedRecap } from '~/components/share/recap/shared-recap';

import { loadSharedRecap } from '../load';
import { recapShareMetadata } from '../metadata';

/**
 * A yearly stats link: totals of one year and nothing they were added up
 * from (docs/strava-data-policy.md §5). Like the activity share page next to
 * it, it stands outside the app shell, is not indexed and never reports its
 * URL.
 */
export const dynamic = 'force-dynamic';
export const metadata = recapShareMetadata;

export default async function SharedRecapPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const { stats, name, expiresAt } = await loadSharedRecap(token);
  return (
    <SharedRecap
      stats={stats}
      name={name}
      expiresAt={expiresAt.toISOString()}
      compareHref={`/share/recap/${token}/compare`}
    />
  );
}
