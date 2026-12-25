# Offline Implementation Plan (superseded)

> **Superseded 14 December 2026.** This is the original web offline design and
> is historical only. It references `src/lib/offline/db.ts`, which no longer
> exists, and must not be used for implementation or acceptance.
>
> Current web offline storage is the scoped `activitymap-sync-v1` IndexedDB
> store in [v1-store.ts](../src/lib/sync/v1-store.ts), driven by the ordered
> writer in [v1-sync.ts](../src/lib/sync/v1-sync.ts) and
> [offline-sync.tsx](../src/components/providers/offline-sync.tsx). See:
>
> - [Summary sync](summary-sync.md) for revision ordering, cached summaries and
>   the web live-to-REST fallback.
> - [ADR 0001: Sync owner identity](adr/0001-sync-owner-identity.md) for account
>   scoping and session fencing.
> - [ADR 0002: Cross-tab library writer](adr/0002-cross-tab-library-writer.md)
>   for the one-writer-per-library lease.
> - [Quality checks](quality-checks.md) for the shared sync-integrity vectors
>   and browser sync coverage.
> - [Strava data policy](strava-data-policy.md) for retention, deletion and
>   offline-cache rules.
>
> Superseded by [#668](https://github.com/wirhabenzeit/activitymap/issues/668),
> part of the consolidation tracked in
> [#636](https://github.com/wirhabenzeit/activitymap/issues/636).

## Goal

Make the web app offline-usable with an **offline read-first** approach:

- Render activities/photos from IndexedDB immediately.
- Refresh in background from network when available.
- Keep edit/sync/delete actions network-only in v1.

## Current Status (Phase 1 started)

- Added IndexedDB scaffolding in [src/lib/offline/db.ts](/Users/dominik/Documents/github/activitymap/src/lib/offline/db.ts):
  - `activities`
  - `photos`
  - `sync_meta`
  - `app_meta`
- Refactored [src/hooks/use-activities.ts](/Users/dominik/Documents/github/activitymap/src/hooks/use-activities.ts) to:
  - Hydrate from IDB using scope key (`auth:*` / `guest:*`)
  - Keep existing network query for background freshness
  - Persist network results back to IDB

## Phases

### 1. IDB Foundation

- [x] Create IDB database and core stores
- [x] Add typed read/write utilities for activities/photos/meta
- [ ] Add scoped clear helpers for logout/account switching

### 2. Read Path Integration

- [x] Make activities hook IDB-first
- [x] Make photos hook IDB-first
- [ ] Ensure stats/map/list read from local datasets without network requirement

### 3. Sync and Invalidation

- [x] Add bootstrap endpoint for initial hydration
- [x] Add delta endpoint (`changes since cursor`)
- [x] Persist sync cursor in `sync_meta`
- [x] Handle deletions explicitly (tombstones/deleted IDs feed)
- [x] Add periodic full reconciliation fallback

### 4. Offline UX Policy

- [ ] Add global online/offline status indicator
- [ ] Disable edit/sync/delete actions offline with clear error messaging
- [ ] Differentiate offline failures from auth/session failures

### 5. Service Worker

- [x] Cache app shell/static assets
- [ ] Add runtime caching for selected GET endpoints
- [ ] Keep map tile caching best-effort (no guaranteed offline map packs)

## Invalidation Rules

- Cursor-based updates for upserts/deletes.
- Schema version-based cache migration/reset.
- User-scope isolation for all cached records.
- Clear user scope on logout or account switch.

## Notes

- v1 intentionally does **not** queue local writes while offline.
- Offline edits should fail fast with explicit UI feedback.

## Retirement status (14 December 2026)

Retired in [#668](https://github.com/wirhabenzeit/activitymap/issues/668):

- The gallery seed and the `retiredLinks`/`account` browser fixtures now commit
  activities and their checkpoint through `applyV1SyncPage` instead of calling
  `setV1SyncState` or deleting rows directly. The summary-sync browser proof
  also uses a page commit for its tombstone case.
- `setV1SyncState`, `deleteActivityDTOsByIds` and
  `deletePhotoDTOsByActivityIds` were removed from the store's public surface.
  `applyV1SyncPage` remains the only page/checkpoint commit API, and
  `upsertActivityDTOs` remains for static fixture scripts that only write rows.

Retired afterwards (24 December 2026):

- **Legacy `/api/v1/sync/changes` fallback.** The handler's repository-based
  branch for a missing `changesPage` is removed, with `resolveChangeItems`, the
  handler's repository dependencies and byte budget, and the adapter reads
  only that branch used (`changesRepo.findAfter`, `changesRepo.retentionFloor`
  and the two `findManyByIds`). `changesPage` is now a required dependency.
  **Evidence:** the deferral asked for a deployment inventory, but no
  deployment state can reach the branch. The route and the handler ship in
  one Next build, so an older build serves its own older handler; this
  build's route always passes `library.changesPage`. The only library
  implementation is `convexAppAdapter`, whose `changesPage` returns a page or
  throws and never returns the `null` that selected the fallback. A newer app
  against an older backend therefore gets an error from `changesPage`, which
  the fallback never caught.
  **Coverage:** the retention floor, the high-water mark, the byte budget,
  tombstones and superseded upserts are tested where they are decided, in
  `backend/tests/sync.test.ts`. `src/server/library/convex.test.ts` covers the
  adapter's ownership and ordering checks. The handler tests keep cursor
  validation, expiry, cursor issue and error mapping.

Retired afterwards (25 December 2026):

- **Legacy `/api/v1/sync/bootstrap` fallback.** The bootstrap handler's
  repository-based branch for a missing `bootstrapPage` is removed, with
  `buildActivitiesPage`, `buildPhotosPage`, the handler's repository
  dependencies and the adapter reads only that branch used (`changesRepo`,
  `freshnessRepo` and `placesRepo`). `bootstrapPage` is now a required
  dependency. It was unreachable for the same reason as the changes
  fallback: the route always passes `library.bootstrapPage`, which returns a
  page or throws.
  **Coverage:** the handler tests and the client sync tests
  (`v1-client.test.ts`, `v1-sync.test.ts`, `sqlite-client-proof.test.ts`) now
  drive bootstrap through `fakeBootstrapPage`
  (`src/server/sync/fake-sync-library.ts`), which follows the backend's
  `bootstrap` operation.
- **Bridge operations without a caller.** `changes`, `retention` and
  `photoIds` are removed from `internal.sync.read` in
  `backend/convex/sync.ts`. The app stopped sending them with the changes
  fallback above, and production ran that build (commit `7076d1ae`) before
  the removal, as `backend/README.md` asks for bridge removals. The backend
  tests that read the feed through them now read `changesPage` or the stored
  rows.
