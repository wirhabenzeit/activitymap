# Sign-in on Vercel Preview

Previews have no Strava sign-in and never call Strava. The signed-out screen has
an **Open my library** button that signs into one seeded athlete's account in the
Preview Convex deployment: the first one in `ACTIVITYMAP_ADMIN_ATHLETE_IDS`.
Editing is off; refresh, import and merge cannot reach Strava.

The button asks for no credential. Anyone who gets past Vercel's deployment
protection, including through a share link, can open that library. Keep Preview
deployments protected.

The sign-in route exists only when all of these hold
(`src/server/config/preview-sign-in.ts`):

- `VERCEL_ENV` is `preview`;
- `ACTIVITYMAP_ADMIN_ATHLETE_IDS` names a numeric athlete ID;
- `ACTIVITYMAP_EXTERNAL_EFFECTS` is not `enabled`;
- `ACTIVITYMAP_CONVEX_SITE` is the Preview deployment.

That athlete can also open the Preview's admin dashboard.

Native apps cannot sign in to a Preview.

## Current Preview backend

Preview uses the Convex project `activitymap-backend-preview` (team
`dominik-schroder`), production deployment `grandiose-mink-27`, separate from
both Production and local development. Vercel Preview holds
`ACTIVITYMAP_CONVEX_SITE=https://grandiose-mink-27.convex.site` and the reader
(`preview1`) and writer (`previeww1`) bridge keys; the deployment holds the
matching `ACTIVITYMAP_BRIDGE_SIGNING_KEYS` and `ACTIVITYMAP_BRIDGE_WRITER_KEYS`.
`ACTIVITYMAP_AUTH_JWT_ISSUER` is `disabled` there, so Preview clients use HTTP
sync rather than live Convex queries.

Nothing deploys this backend automatically. After a change under `backend/`
that a Preview needs, deploy it from `backend/` with a CLI configured for this
project:

```sh
pnpm exec convex dev --configure existing --team dominik-schroder --project activitymap-backend-preview --once
pnpm exec convex deploy -y
```

## Vercel setup

In the Vercel **Preview environment**, set:

- `ACTIVITYMAP_ADMIN_ATHLETE_IDS`: as in Production, seeded athletes;
- `BETTER_AUTH_SECRET`: distinct from Production's;
- the Preview backend settings above.

Do not set `ACTIVITYMAP_EXTERNAL_EFFECTS`. Preview needs no Strava credentials.
A build fails early if either of the first two is missing.

## Seeding Preview data

Preview cannot import from Strava. Instead, the Preview Convex deployment is
seeded from a filtered production snapshot:

```sh
ACTIVITYMAP_ADMIN_ATHLETE_IDS=123456 pnpm preview:seed            # export, filter, import
ACTIVITYMAP_ADMIN_ATHLETE_IDS=123456 pnpm preview:seed --dry-run  # report counts only
```

The Convex CLI must be logged in with access to both deployments. Production
is only exported. The import replaces all data in the Preview deployment
(`activitymap-backend-preview`), and the script refuses any other target.

What is copied (`scripts/preview-seed/filter.mjs`):

- The libraries of the given athletes (default
  `ACTIVITYMAP_ADMIN_ATHLETE_IDS`): owners, activities, recordings and their
  stored files, photos, stats and change history.
- The shared place catalogue.
- Those athletes' user and Strava account records, **without** tokens.
  Sessions, verifications and JWT keys are never copied.

Share links, ingestion queues, provider events, rate limits, budgets and
nonces are emptied. A new table in `backend/convex/schema.ts` stops the seed
until it has a rule. After seeding, sign in on any Preview: Better Auth finds
the copied Strava account, stores Preview's own tokens on it and attaches the
session to the seeded user, whose library then appears without an import.

The copy is a snapshot; run the seed again to refresh it. Edits made on a
Preview stay there until the next seed.
