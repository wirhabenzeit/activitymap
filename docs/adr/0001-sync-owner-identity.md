# ADR 0001: Enforce library owner identity across web sync protocols

- **Status:** Accepted
- **Date:** 2026-12-13
- **Tracking:** [#646](https://github.com/wirhabenzeit/activitymap/issues/646) (C01 from [#645](https://github.com/wirhabenzeit/activitymap/issues/645) under [#636](https://github.com/wirhabenzeit/activitymap/issues/636))
- **Coordinates with:** [#227](https://github.com/wirhabenzeit/activitymap/issues/227) (composed lifecycle coverage), [#488](https://github.com/wirhabenzeit/activitymap/issues/488) (passive retention cleanup), [#647](https://github.com/wirhabenzeit/activitymap/issues/647) (cross-tab same-owner writer coordination)

## Context

The web client initializes its in-memory user from SSR props (`AuthProvider`) and scopes IndexedDB storage by `auth:<userId>`. Network sync transports, however, authenticate using the browser's live cookie jar:

- REST sync (`/api/v1/sync/bootstrap`, `/api/v1/sync/changes`), stream summaries, and activity mutations send `credentials: 'include'` / `'same-origin'`.
- Convex live sync (`startLiveSession`) mints short-lived JWTs from `/api/auth/token` using the current cookie both on startup and on 15-minute token refresh.

When another tab in the same browser signs out or switches accounts (`A -> B`), an open tab still targeting `auth:A` could:

1. Receive `409 sync_rebootstrap_required` on `/api/v1/sync/changes` for a different athlete and treat it as an ordinary cursor compaction, rebootstrapping `B`'s library into `auth:A`.
2. Receive `200` responses for empty libraries, photo bootstrap pages (`cursor` omitted), delete-only change pages, or cards without derived `placeMatches`, bypassing the store's prior `placeMatches`-only scope check.
3. Re-authenticate its live Convex WebSocket with a fresh JWT for `B`, reload `B`'s cards/photos into `auth:A` (even when `libraryVersion` differed, because live reloads replaced `heldIds`), or fall back to REST under `B`'s cookie.
4. Clear partial local data in non-replacing bootstrap before the first page's owner was verified.
5. Misclassify a recreated account for the same Strava athlete (same `athleteId`, new `userId`) if checks looked only at `athleteId`.

iOS is unaffected because native sync uses per-device bearer tokens and already embeds `(owner._id, userId, athleteId)` in its native dataset version.

## Options considered

1. **Client-only polling of `/api/v1/me` before each sync:**
   - Adds a network round-trip to every sync and still leaves a race window between `/api/v1/me` and subsequent bootstrap/changes/photo/summary pages or Convex token refreshes.
2. **Breaking `/api/v2` sync endpoints with required owner parameters:**
   - Unnecessary cost and breaks released iOS clients without gaining extra protection over additive `/api/v1` fields and optional headers.
3. **Layered additive owner identity in `/api/v1` and Convex + optional expected-owner header + fail-closed client & store enforcement (chosen):**
   - Binds every request, response, live token, and IndexedDB commit to the expected `userId` (canonical scope owner) and `athleteId`, while staying strictly backward-compatible with `/api/v1` and released iOS builds.

## Decision

### 1. Canonical owner identity

An authenticated web library scope (`auth:<userId>`) is owned by `(userId, athleteId?)`, where `userId` is canonical (distinguishing recreated accounts for the same Strava athlete) and `athleteId` is pinned as soon as known and recorded on `V1SyncState.ownerAthleteId`.

### 2. Additive REST `/api/v1` contract

- **Response owner metadata:** `SyncOwner = { userId: string, athleteId: idString }` is added as an optional `owner` field on `SyncBootstrapPageDTO`, `SyncChangesPageDTO`, `ActivityStreamSummaryDTO`, `ActivityStreamSummariesDTO`, `ActivityCompactStreamSummaryDTO`, and `ActivityCompactStreamSummariesDTO`. Current servers always populate it.
- **Optional request fencing header:** Web clients send `X-ActivityMap-Expected-User: <userId>` on REST sync, stream summary, and activity mutation requests. When present and different from the authenticated `Actor.userId`, handlers reject immediately with `409 session_owner_mismatch` before querying or returning another account's rows. Error bodies disclose no details about the active session's owner.
- **Cursor mismatch disambiguation:** `GET /api/v1/sync/changes` keeps `409 sync_rebootstrap_required` for a foreign-athlete cursor (preserving existing client expectations) and attaches `details: { reason: 'owner_mismatch' }` so web clients distinguish account mismatch from cursor expiry/compaction.

### 3. Additive Convex live contract (`backend/convex/library.ts`)

- `libraryVersion(owner)` embeds `JSON.stringify([owner._id, owner.userId, owner.athleteId])` alongside `epoch`, `generation`, `matchingVersion`, and projection versions, matching `nativeSync.ts`.
- `library:list`, `library:changes` (both `reload: true` and `reload: false`), and `library:photos` include `owner: { userId, athleteId }`.
- `library:activity` keeps its `ActivityDTO | null` return shape for rollout compatibility; ownership is verified via the pre-auth JWT gate plus `athlete` / `placeMatches.userId` checks.

### 4. Client & persistence enforcement

- **Pre-auth JWT gate:** `createVerifiedTokenFetcher` decodes the JWT `sub` claim before handing any token to `ConvexClient.setAuth`. A mismatched `sub` is never installed on the client and triggers `SyncOwnerMismatchError` without falling back to REST.
- **Fail-closed page & store gates:** `runV1Sync`, `LiveLibrary`, `syncLivePhotos`, `loadLiveActivityDetail`, stream summary fetchers, and `v1-store` (`applyV1SyncPage`, `commitActivityResponse`, `upsertPhotoDTOs`) reject mismatched owner metadata, `activity.athlete`, `photo.athlete_id`, or `placeMatches.userId` before clearing, publishing, or persisting. Non-replacing bootstraps defer `clearV1Scope` until page 1 passes owner verification.
- **Session reconciliation preserving the last valid scoped library:** On `SyncOwnerMismatchError` (or a cross-tab `activitymap:session-changed` hint), `OfflineSyncProvider` verifies the authoritative session via `GET /api/v1/me` (coalesced per `(userId, authSession)`):
  - `indeterminate` (offline, network error, 5xx, 429): preserve the last valid `auth:<userId>` snapshot, rows, summaries, and checkpoint untouched.
  - `same_owner`: preserve `auth:<userId>` and schedule a bounded recovery sync.
  - `signed_out` (`401`): retire and clear the departing scope through `retireLibrarySync`.
  - `replaced` (different `user.id`): retire and clear the departing scope, bump `authSession`, and establish the confirmed owner's separate scope.

## Compatibility and rollout implications

- **OpenAPI `/api/v1` and released iOS clients:** Adding optional response fields (`owner`), an optional request header (`X-ActivityMap-Expected-User`), optional error `details`, and a new error code (`session_owner_mismatch`) is non-breaking under [api-compatibility-and-deprecation.md](../api-compatibility-and-deprecation.md). Released iOS builds ignore unknown JSON fields and omit the optional header. `pnpm openapi:check-breaking` verifies structural compatibility against `main`.
- **Next.js web rollout and mixed-version transition:**
  - Newly loaded web tabs receive the updated client bundle and talk to matching `/api/v1/*` Route Handlers deployed atomically in the same Next.js build, so they immediately send `X-ActivityMap-Expected-User` and verify `owner` on every response.
  - **Already-open pre-fix web tabs remain wire-format compatible** (they safely ignore the additive `owner` response field and omit `X-ActivityMap-Expected-User`), **but they do not gain the new ownership checks while still running the old JavaScript bundle**: they neither send `X-ActivityMap-Expected-User`, nor inspect `owner` or JWT `sub`, nor distinguish `details.reason === 'owner_mismatch'` on a `409 sync_rebootstrap_required`.
  - Existing tabs acquire the enforced client only when they load the updated bundle via a document navigation, reload, or service-worker update followed by reload. Account isolation for C01 / #646 is therefore **not** fully deployed for an active browser profile until both (a) the updated Next.js and Convex deployments are live and (b) pre-fix open tabs have reloaded onto the updated bundle (or had their sessions retired).
- **Independent Convex rollout:** Convex deploys independently of Vercel. If an updated web bundle reaches an older Convex deployment that does not yet emit `owner` on `library:*`, `LiveLibrary` treats missing `owner` as a capability gap (falling back to the same-deploy REST sync, which enforces `owner`) rather than persisting unverified live data. Any _present_ mismatched `owner` or mismatched JWT `sub` always raises `SyncOwnerMismatchError` and never falls back to REST; an independent recovery controller keeps `online`, `visibilitychange`, periodic, and manual retry listeners armed while verification is inconclusive or cooling down so live sync recovers without a page reload once the owner is confirmed. Changing `libraryVersion` causes existing open live tabs to perform one reload on deploy (pre-fix open live tabs still require a page reload to acquire client-side JWT and `owner` enforcement).

## Consequences and follow-up

- Account isolation is enforced at request admission, response validation, live token handoff, and IndexedDB commit time.
- Passive cleanup of disconnected, expired, or orphaned scopes on fresh loads remains tracked separately in [#488](https://github.com/wirhabenzeit/activitymap/issues/488).
- Cross-tab same-owner writer serialization (`navigator.locks` or equivalent) remains tracked separately in [#647](https://github.com/wirhabenzeit/activitymap/issues/647) and may add a companion ADR when implemented.
