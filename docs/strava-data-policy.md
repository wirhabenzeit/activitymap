# Strava Data Policy

Status: **Accepted**

## 1. Access and credentials

- ActivityMap accesses Strava data only for the athlete who authorized it.
- Strava credentials remain server-side. Clients receive only ActivityMap
  credentials and approved response data.
- ActivityMap does not expose Strava data through feeds, search, discovery, or
  a general public API.

Account resolution requires an explicit user or Strava account identity. The
read-only repository lookup is separate from credential normalization,
reconnection and refresh in `server/application/account-credentials.ts`.
Optional request-global session lookup lives in the transport adapter
`server/auth/request-account.ts`; raw Strava credentials remain server-only.

Better Auth-native token columns take precedence, with legacy columns retained
as a fallback and mirrored on normalization/refresh. Reconnection clears the
revocation/erasure markers only while the same grant contains a live OAuth
access token. Every credential or reconnection write locks the linked user
before the Strava account and compares both token representations, expiry,
account identity, update version and revocation markers. A deleted, revoked or
reauthorized grant rejects late work rather than accepting an older refresh.
The refresh callback persists before the Strava client accepts new tokens.

The credential service injects its clock, client and persistence. It propagates
upstream typed errors and retry metadata; local write failures keep their
original cause and whether refresh already succeeded upstream. Activity
application boundaries classify credential failures before making activity
requests. Deterministic service/repository tests cover freshness, compatibility,
reconnection, failed persistence, 429/401/5xx and controlled revoke/reconnect or
delete/recreate races; these tests use fake transactions and clients, not a live
backend or Strava accounts.

## 2. Retention and freshness

- Cached Strava data must be revalidated within seven days. The server
  enforces this: the hourly summary reconciliation re-reads each connected
  athlete's activity summaries at least once every seven days (a new scan
  starts after six days, so a multi-run scan finishes inside the limit). A
  changed summary invalidates the affected detail geometry and streams, which
  are then fetched again.
- Webhooks provide the prompt update path; periodic reconciliation is the
  safety net.
- Clients do not enforce their own expiry. The web cache and the native app
  mirror the server: whenever they are connected they apply its upserts and
  tombstones from their saved change cursor. A device that stays offline keeps
  its last copy and receives changes, deletions and deauthorization when it
  next connects. Sign-out, sign-in expiry and Strava disconnection clear it.

## 3. Deletion and deauthorization

- Account settings on web and iOS offer **Delete account and data**, with an
  explicit permanent-deletion confirmation. `POST /api/v1/account/delete`
  authenticates the current session, requires `{ "confirmation": "DELETE" }`,
  and accepts no target user ID. Cookie requests require a same-origin `Origin`;
  native clients use signed bearer authentication.
- User-requested deletion runs immediately through the same transactional cleanup
  as scheduled erasure. It removes the account, all sessions, imported activities,
  photos, streams, share links, ingestion/sync state, webhook records and associated
  verification records. It does not delete original activities on Strava. A later
  sign-in creates a fresh ActivityMap account and import.
- The initiating client clears its offline data before finishing. The native
  app also clears its ambient cache of public base-map tiles; that cache holds
  no Strava data, so a failed clear is best-effort and never reverses or blocks
  the already-confirmed account deletion. Web also clears the
  service-worker shell/static caches and notifies other open tabs. Other
  devices learn of revoked sessions when they next contact the server; an offline
  device cannot receive the deletion immediately. In-flight imports recheck the
  original account identity before committing, so a fresh signup cannot receive
  work started for the deleted account.

- Data deleted or made unavailable on Strava must be removed promptly and no
  later than 48 hours after ActivityMap learns of the change.
- Deauthorization stops credential use immediately, invalidates share links,
  and schedules permanent deletion of Strava-derived data within 30 days.

## 4. Storage

- Better Auth-native account fields are the canonical Strava credential
  representation.
- Offline clients store only the authenticated athlete's scoped data and clear
  it on logout, account change, deauthorization, or server tombstones.
- Native clients keep a bounded ambient cache of public base-map tiles so
  recently viewed areas remain usable offline. It is account-agnostic and
  contains no Strava-derived data, so ordinary sign-out keeps it. Confirmed
  account deletion clears it together with the scoped data.
- Logs and analytics must redact credentials, private share tokens, and other
  secrets.

## 5. Athlete-directed private track sharing

The authenticated athlete can share a private, read-only map of the tracks of
activities they select. Shared tracks are still Strava-derived data;
ActivityMap treats deliberate private sharing by the athlete as covered by the
API Agreement's express-consent provisions.

A share discloses a fixed, track-level allow-list for each selected activity:
the route line, its elevation profile (elevation and position by distance),
name, sport type, start date and time, distance, moving time, elevation gain
and average speed. It never discloses heart rate, power or
calories; kudos, comments, achievements or other athletes; descriptions,
photos, gear or device metadata; or exact start and end coordinates. The
allow-list is enforced server-side in `src/contracts/share/activity.ts`.

A private share must:

- contain only activities explicitly selected by the athlete;
- show the exact activity scope, disclosed fields, expiry and route privacy
  alongside an explicit **Create link** action before creation;
- hide the first and last 200 m of each route and elevation profile by
  default, trimmed before they leave the server; showing the full route is an
  explicit opt-in;
- use an unguessable token stored server-side only as a hash;
- have a finite expiry of at most 30 days and immediate athlete-controlled
  revocation;
- be non-indexed and absent from analytics, logs, and referrer headers; and
- grant no account, API, discovery, list, or unrelated-activity access.

The athlete chooses recipients by deciding who receives the link. Broader or
public sharing requires a new policy decision.

### Yearly stats links

The athlete can also share the stats of one calendar year. This link shares
**totals only**. It never shares the activity library, a list of activities,
or any single activity's name, date, route, place or photo.

It discloses a fixed allow-list, enforced in `src/contracts/share/recap.ts`:
the year, number of activities, distance, elevation gain, moving time, active
days, length of the longest streak, number of visited countries, sport split in
percent, and moving time per month. Which countries is never shared. The athlete's first name is a separate, explicit opt-in.

In addition to the rules above for tokens, expiry, revocation, indexing,
analytics and access, a yearly stats link must:

- show the athlete the exact stats, calculated by the server, before
  **Create link**;
- leave out private activities, and every activity whose visibility Strava has
  not confirmed: the setting is unknown, or the latest read is still owed,
  failed or was refused, or Strava's list no longer holds the activity;
- show nothing at all while Strava refuses ActivityMap access to the
  athlete's activities;
- send recipients totals no more precise than the preview shows them;
- be created only by the account whose stats were previewed: after a change of
  account the new account's stats need their own review;
- store no totals and name no activities: totals are added up when the link is
  opened, so deleted or newly private activities drop out; and
- never accept totals from a client.

**Compare with mine** requires sign-in and shows the visitor's totals, by the
same rules, next to the shared ones. It is one-way: the athlete who created the
link is not told about the visit and never receives the visitor's totals. The
visitor can share back only by creating their own link. The link's token is not
stored for the sign-in round trip; it stays in the browser tab.

Strava requires explicit consent before one user's data is shared with other
users:

> You must always respect Strava users and comply with their privacy choices.
> This includes not sharing a Strava user's data with other users, end users of
> your application, or third parties without explicit consent.

The athlete gives that consent by reviewing the exact stats and choosing
**Create link**, and withdraws it by revoking the link. The visitor's stats are
shown only to the visitor, so comparing shares nothing of theirs.
