import { headers } from 'next/headers';

import { CompareSignIn } from '~/components/share/recap/compare-sign-in';
import {
  RecapCompareNotice,
  RecapComparison,
} from '~/components/share/recap/recap-comparison';
import { connectFailure } from '~/lib/auth-return';
import { message } from '~/lib/presentation/messages';
import { ownRecapForActor } from '~/server/application/share-recaps';
import { resolveActor } from '~/server/auth/actor';
import { previewSignInAthleteId } from '~/server/config/preview-sign-in';

import { loadSharedRecap } from '../../load';
import { recapShareMetadata } from '../../metadata';

/**
 * The shared year next to the signed-in visitor's own. The visitor's totals
 * are rendered for them alone: nothing about the visit reaches the athlete
 * who created the link.
 */
export const dynamic = 'force-dynamic';
export const metadata = recapShareMetadata;

export default async function CompareRecapPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const { token } = await params;
  const shared = await loadSharedRecap(token);
  const sharedHref = `/share/recap/${token}`;
  const { year } = shared.stats;

  const { error } = await searchParams;
  const signIn = {
    year,
    sharedHref,
    previewSignIn: previewSignInAthleteId() !== null,
    returnedFailure: connectFailure(String(error ?? '')),
  };
  const actor = await resolveActor(await headers());
  if (!actor) return <CompareSignIn key="sign-in" {...signIn} />;
  if (actor.athleteId === shared.athleteId)
    return (
      <RecapCompareNotice
        year={year}
        text={message('sharing.recap.compare.own')}
        sharedHref={sharedHref}
      />
    );
  const mine = await ownRecapForActor(actor, year);
  // Without access an import never finishes, and older stats may be wrong.
  if (mine.reconnect)
    return <CompareSignIn key="reconnect" reconnect {...signIn} />;
  // Half an import would make an unfair comparison.
  if (!mine.imported)
    return (
      <RecapCompareNotice
        waiting
        year={year}
        text={message('sharing.recap.compare.importing')}
        sharedHref={sharedHref}
      />
    );
  return (
    <RecapComparison
      theirs={shared.stats}
      mine={mine.stats}
      name={shared.name}
      sharedHref={sharedHref}
    />
  );
}
