import 'server-only';

import type { SharedRecapStats } from '~/contracts/share/recap';
import type { Actor } from '~/server/auth/actor';
import {
  findStravaAccountInternal,
  findUserInternal,
} from '~/server/auth/users';
import { startLibrary } from '~/server/library';
import { generateShareToken, hashShareToken } from '~/server/sharing/tokens';
import {
  type CreateRecapLinkInput,
  createRecapLinkInputSchema,
} from '~/server/sharing/validators';
import {
  type ConvexShareLinks,
  convexRecapView,
  convexShareLinks,
} from '~/server/sync/convex-shares';

import { ShareLinkUnavailableError } from './share-links';

/**
 * Yearly stats links. Such a link shares the totals of one calendar year and
 * nothing else: no activities, names of activities, dates, places or routes
 * (`~/contracts/share/recap.ts` is the allow-list). The backend adds the
 * totals up whenever the link is opened. Listing and revoking work as for
 * every other share link (`./share-links.ts`).
 */

/** The first name alone; Strava accounts hold "First Last". */
export function firstName(name: string | null | undefined): string | null {
  return name?.match(/\S+/)?.[0] ?? null;
}

export type ShareRecapsDeps = {
  now?: () => Date;
  generateToken?: () => string;
  links?: (
    actor: Actor,
  ) => Pick<ConvexShareLinks, 'createRecap' | 'recapStats'>;
  view?: typeof convexRecapView;
  startLibrary?: (actor: Actor) => Promise<unknown>;
  nameOf?: (userId: string) => Promise<string | null | undefined>;
  account?: (
    athleteId: string,
  ) => Promise<{ userId: string; revokedAt: Date | null } | null | undefined>;
};

const resolveDeps = (deps: ShareRecapsDeps) => ({
  now: deps.now ?? (() => new Date()),
  generateToken: deps.generateToken ?? generateShareToken,
  links: deps.links ?? convexShareLinks,
  view: deps.view ?? convexRecapView,
  startLibrary: deps.startLibrary ?? startLibrary,
  nameOf:
    deps.nameOf ??
    (async (userId: string) => (await findUserInternal(userId))?.name),
  account:
    deps.account ??
    ((accountId: string) => findStravaAccountInternal({ accountId })),
});

export type OwnRecap = {
  stats: SharedRecapStats;
  name: string | null;
  /** False until the whole activity list was imported once. */
  imported: boolean;
};

/** The actor's own totals, exactly as a link to them would show them. */
export async function ownRecapForActor(
  actor: Actor,
  year: number,
  deps: ShareRecapsDeps = {},
): Promise<OwnRecap> {
  const { links, startLibrary, nameOf } = resolveDeps(deps);
  // Someone who just signed in to compare has not opened the app yet. This
  // also starts the import of their activities.
  if (!actor.convexEpoch) await startLibrary(actor);
  const [own, name] = await Promise.all([
    links(actor).recapStats(year),
    nameOf(actor.userId),
  ]);
  return { ...own, name: firstName(name) };
}

/** Create a link to one year's totals. The token is returned once. */
export async function createRecapLinkForActor(
  actor: Actor,
  input: CreateRecapLinkInput,
  deps: ShareRecapsDeps = {},
): Promise<{ id: string; token: string; expiresAt: Date }> {
  const { now, generateToken, links } = resolveDeps(deps);
  const { expiresInMs, ...recap } = createRecapLinkInputSchema.parse(input);
  const token = generateToken();
  const link = await links(actor).createRecap({
    ...recap,
    tokenHash: hashShareToken(token),
    expiresAt: now().getTime() + expiresInMs,
  });
  return { id: link.id, token, expiresAt: new Date(link.expiresAt) };
}

export type SharedRecap = {
  /** For the server's own check of whose link this is; never rendered. */
  athleteId: number;
  name: string | null;
  expiresAt: Date;
  stats: SharedRecapStats;
};

/** What a yearly stats link shows. Every failure is the same answer. */
export async function getSharedRecap(
  rawToken: string,
  deps: ShareRecapsDeps = {},
): Promise<SharedRecap> {
  const { view, account, nameOf } = resolveDeps(deps);
  if (!rawToken) throw new ShareLinkUnavailableError();
  const shared = await view(hashShareToken(rawToken));
  const owner = shared && (await account(shared.athleteId));
  if (!shared || !owner || owner.revokedAt)
    throw new ShareLinkUnavailableError();
  return {
    athleteId: Number(shared.athleteId),
    name: shared.showName ? firstName(await nameOf(owner.userId)) : null,
    expiresAt: new Date(shared.expiresAt),
    stats: shared.stats,
  };
}
