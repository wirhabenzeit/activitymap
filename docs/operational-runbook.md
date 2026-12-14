# Operational runbook

Use production logs and the production Convex deployment only through
approved access.
Do not paste credentials, webhook payloads, or personal data into tickets.

## API failures

Ask for the response `X-Request-Id` and search structured logs for that ID.
The `/api/v1` completion line includes route, method, status, and duration.

For `429 rate_limited`, honor `Retry-After`. Investigate only if normal client
traffic is being limited repeatedly or failures affect many users.

## Webhook events

A Strava activity event is recorded in Convex (`providerEvents`) before Strava
is answered. If Convex cannot take it, the webhook answers with an error and
Strava delivers the event again. Each recorded event queues an ingestion job
for its activity.

Look for `[Webhook]` errors in the production logs. Missed or lost events are
picked up by the account's reconciliation sweep, which re-reads the activity
list from Strava every six days.

## Failed ingestion

Ingestion jobs (`ingestionJobs` in Convex, one per account and activity) run
in phases: the activity, its recording, its place matches. `/admin` lists the
current problems and, on a user's page, how many jobs failed or are blocked and
why. The jobs themselves (status `failed` or `blocked`, with their `error`) are
on the Convex dashboard. A
failed job is retried by the account's next sweep, which requests every
activity that is still incomplete. To retry one activity sooner, run
`pnpm exec convex run ingestion:request '{"userId":"<userId>","id":"<activity>"}'`
in `backend/` against the production deployment; `ingestion:status` with the
same `userId` then shows the job with its error. To retry all, start the sweep:
the account's owner can use **Check Strava for missing activities** in Settings
(at most once an hour), or an operator can send the write bridge's `sweepNow`
operation for the account.

If `/admin` says that re-matching stopped, the walk over a publication's changed
tiles ended before it was done. A daily job starts it again. To start it
sooner, run `pnpm exec convex run maintenance:resumeRematchWalks` in `backend/`
against the production deployment. Repeating it is harmless.

A `blocked` job waits for the account's Strava credentials to change, for
example after a reconnect.

If `/admin` says a scheduled job is late, look at its runs: the Convex jobs in
the deployment's Convex dashboard (Schedules, Cron jobs), the account erasure in
the `activitymap-cron` Worker's logs in Cloudflare. A Convex job records its
success only when its work succeeds, so a failed run shows there with its
error.

## Credential revocation

The athlete-deauthorization webhook clears stored Strava tokens immediately,
marks the account revoked, and schedules its erasure 30 days later (sign-in
records in Convex, `~/server/strava/convex-webhook.ts`). The hourly `erase-revoked-athletes` job
deletes due data after 30 days. See [Strava data policy](strava-data-policy.md)
for the policy.

If revocation appears stuck, check the records in this order.

1. Check the production logs for the athlete webhook.
2. Confirm the account's revocation and erasure times are set and its tokens
   are empty.
3. Check the erasure job in Workers Logs after the scheduled time.

Never clear revocation fields manually. A genuine reconnect through Strava
OAuth clears them safely.

## Forced sync rebootstrap

`409 sync_rebootstrap_required` means the cursor is invalid, belongs to another
athlete, is beyond the current feed, or is older than 90 days. For one client,
this is routine: clear its local sync state, call `/api/v1/sync/bootstrap`, then
resume changes from the returned `snapshotCursor`.

Investigate when many clients start receiving 409s together or one client gets
another 409 immediately after a successful bootstrap. Use request IDs to check
for a recent retention/configuration change, backend restore, stale cursor
reuse, or a server regression.

## Production library releases

A green PR checks the candidate code. Production Convex deploy runs after merge
and uses the Production environment. Keep its approval requirement while main
allows direct pushes. Review the [deployment queue](https://github.com/wirhabenzeit/activitymap/actions/workflows/convex-production.yml)
after merging. Cancel an obsolete waiting run, then approve the newest main
revision. GitHub can replace pending runs while an older approval blocks the
queue. A stale approval now fails before the deploy command.

The independent Production Convex monitor checks completed runs and runs on a
ten-minute schedule. It fails and creates or updates one GitHub issue on a
failed latest run or an outstanding run aged at least 15 minutes. Scheduled
runs can be delayed. Watch repository Issues or Actions for notifications.
A successful latest run closes the bot issue. Verify the web deployment
separately.

Vercel production builds call the anonymous library:capabilities query before
building. The same check runs after Convex deployment. It verifies support for
library owner v1 without accessing account records. Keep Vercel system variables
enabled and ACTIVITYMAP_CONVEX_URL set to the production Convex URL. Deploy
the probe before the first gated web release. If the web build times out,
approve the latest backend, verify its smoke check, then redeploy the latest
main revision on Vercel. Preview and local builds skip the production check.
For future incompatible changes, add a new capability alongside existing
ones, test the corresponding queries and require it in the web build before
using it. Preserve support for older clients during rollout.

Confirm a signed-in browser completes Sync now and shows a known library.
If live sync falls back, check Settings → Sync & data for the REST error.
HTTP 200 alone does not establish successful JSON decoding, schema validation
or IndexedDB commit. Keep the local cache and never bypass account checks.
