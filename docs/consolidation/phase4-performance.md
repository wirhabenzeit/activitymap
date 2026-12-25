# Phase 4 performance evidence · large synthetic library and summary delivery

Baseline [38e63cdd](https://github.com/wirhabenzeit/activitymap/tree/38e63cdd), 14 December 2026, newer than the fc8d9912 baseline named in #229. Tracks [#229](https://github.com/wirhabenzeit/activitymap/issues/229) and [#230](https://github.com/wirhabenzeit/activitymap/issues/230) under [#636](https://github.com/wirhabenzeit/activitymap/issues/636). Read with [ADR 0001](../adr/0001-sync-owner-identity.md) for the mixed-version sync contract.

This records a reproducible local measurement of a synthetic mixed library and its compact summary catch-up. It establishes engineering costs and delivery counts only. It does **not** establish a physical-device budget, SwiftData or IndexedDB allocation, production compact writes, or production summary delivery, and it does not close either issue.

The synthetic measurements used no user data, production deployment, database, credential or external request; the corpus is generated from the existing deterministic fixtures. The one exception is the read-only [production check of 24 December](#production-check--24-december-2026), which recorded aggregate counts only.

## Reproduce

```sh
pnpm install
node --import tsx scripts/benchmark-large-library.ts
```

The script writes `output/phase4-performance/measurements.json` (git-ignored) and prints the same report. Options:

```sh
# smaller local pass, or skip the portable Swift codec
node --import tsx scripts/benchmark-large-library.ts --sizes 2000 --repetitions 3
node --import tsx scripts/benchmark-large-library.ts --skip-swift
```

Each library size runs in its own Node process, so timing is not polluted by earlier sizes. Timing repeats five times per size. The optional Swift pass compiles `scripts/proofs/large-library-benchmark.swift` with `swiftc -O` against the generated DTOs and `CompactStreamCodec`, then replays the same 2,000 summaries through the native codec. It requires the local Swift toolchain but no simulator or device.

Related existing checks: `node --import tsx scripts/benchmark-summary-sync.ts` regenerates the 5,000-DTO [payload budget](../summary-sync-payload-budget.json); `pnpm benchmark:compact-streams` regenerates the per-case [codec benchmark](../compact-stream-summary-benchmark.json); `bash scripts/verify-compact-stream-codec.sh` checks the Swift golden vectors.

## Synthetic library

The library is deterministic, newest first, with current stream metadata and one summary per activity. It uses the existing [compact-stream corpus](../../scripts/fixtures/compact-stream-corpus.ts), which covers short, smooth and long rides, noisy power, flat and negative altitude, pauses with irregular axes, time-only/no GPS, sparse sensors, a GPS discontinuity and no usable axis. Every summary is shifted by a deterministic whole-codec-unit offset, so activities are not byte-identical copies and the totals are not inflated by repeated strings.

| Corpus case            | Share |
| ---------------------- | ----: |
| smooth-ride            |   30% |
| short-ride             |   25% |
| indoor-time-no-gps     |   10% |
| noisy-power            |    8% |
| sparse-sensors         |    7% |
| flat-negative-altitude |    5% |
| pauses-irregular-axis  |    5% |
| long-ride              |    5% |
| no-axis                |    3% |
| gps-discontinuity      |    2% |

Sizes are 2,000, 5,000 and 10,000 activities, covering the scales named across #229. The equal-weight [payload budget](../summary-sync-payload-budget.json) remains a separate scenario; its 5,000-activity total is higher because it repeats every case equally, including 10% long rides.

## Payload, batch and storage results

Measured 2026-12-14 (11:37 UTC) on an Apple M6 Mac (12 logical CPUs, 18 GiB), Node v24.22.3, macOS `darwin/arm64`. Bytes are UTF-8 JSON from the production DTO schemas and compact codec.

| Activities | Compact DTO bytes | Rounded-array DTO bytes | Compact saving | Largest compact | Largest legacy | Summary batches |
| ---------: | ----------------: | ----------------------: | -------------: | --------------: | -------------: | --------------: |
|      2,000 |         5,440,572 |              17,745,043 |          69.3% |         4,776 B |       14,502 B |              20 |
|      5,000 |        13,601,406 |              44,361,000 |          69.3% |         4,776 B |       14,502 B |              50 |
|     10,000 |        27,202,810 |              88,723,865 |          69.3% |         4,776 B |       14,502 B |             100 |

Compact summaries are about 2.7 KiB per activity at 5,000, against about 8.9 KiB for the rounded-array DTO. That separates codec compression from the smaller field set only crudely: both DTOs carry the same metadata, and the rounded arrays include the values the compact form delta-encodes. The aggregate 69.3% is consistent with the historical per-case 63–88% JSONB column result recorded in [compact summaries](../compact-stream-summaries.md#measurements-and-limits).

Batch sizes are per `GET /api/v1/stream-summaries/compact?ids=…`, capped by the production `STREAM_SUMMARY_PREFETCH_BATCH = 100`:

| Scenario per 100 IDs                        |     Bytes |   Gzip | Brotli q5 |
| ------------------------------------------- | --------: | -----: | --------: |
| Typical mixed batch (largest observed)      |   288,981 | 13,762 |     5,239 |
| Largest 100 summaries in the library        |   477,715 |  7,497 |     3,233 |
| Same largest 100 as rounded arrays (legacy) | 1,396,986 |      — |         — |

The periodic mixture makes every 100-activity batch almost identical, so the typical and largest observed batch are the same. The sorted worst case is the real upper bound for a batch of the largest shape; compression is lower because those payloads are already repetitive. The payload totals above exclude HTTP headers, the per-batch response envelope and TLS/CDN compression; the per-batch columns are local Node zlib, not deployed transfer.

Storage proxies, measured once per size in a temporary directory:

| Activities | JSONL apparent | JSONL allocated | Per-record files apparent | Per-record files allocated |
| ---------: | -------------: | --------------: | ------------------------: | -------------------------: |
|      2,000 |      5,442,571 |       5,443,584 |                 6,074,352 |                 11,878,400 |
|      5,000 |     13,606,405 |      13,606,912 |                15,185,856 |                 29,696,000 |
|     10,000 |     27,212,809 |      27,213,824 |                30,371,710 |                 59,392,000 |

These are file-system proxies, not client storage. The per-record wrapper includes the activity ID and metadata again, and one 4 KiB block per file dominates its allocation. A packed IndexedDB or SwiftData store behaves like the JSONL column, not the per-record column. The existing [Chromium record](../summary-sync-browser-verification.json) measured 10,309,632 bytes of origin growth for 5,000 records including IndexedDB overhead and minimal activity rows; this synthetic DTO total is a different corpus and schema boundary.

## Codec timing

Five repetitions per size. Each repetition encodes and then decodes every summary; per-summary values are medians of the five repetition medians, totals are medians with the observed range.

| Activities |   Encode total (range) |   Decode total (range) | Encode per summary | Decode per summary |
| ---------: | ---------------------: | ---------------------: | -----------------: | -----------------: |
|      2,000 | 177.2 ms (149.4–215.8) |    39.8 ms (36.2–64.9) |            52.1 µs |            21.3 µs |
|      5,000 | 357.0 ms (312.8–587.8) |    83.8 ms (81.7–87.6) |            49.0 µs |            19.7 µs |
|     10,000 | 725.2 ms (624.6–850.9) | 166.4 ms (150.0–186.0) |            49.6 µs |            19.7 µs |

Portable Swift, 2,000 vectors × 5 repetitions, `swiftc -O`, macOS Foundation:

| Codec                      |        Encode total |        Decode total | Encode per summary | Decode per summary |
| -------------------------- | ------------------: | ------------------: | -----------------: | -----------------: |
| Swift `CompactStreamCodec` | 12.0 ms (11.3–12.4) | 14.3 ms (13.7–15.1) |   7.3 µs (p95 9.7) |  9.7 µs (p95 13.6) |
| TypeScript codec           |            177.2 ms |             39.8 ms |            52.1 µs |            21.3 µs |

The Swift harness also re-encoded and re-decoded all 10,000 round trips and required exact equality with the TypeScript envelopes and original rounded summaries, so the timing is not buying a different output. The Swift path is roughly seven times faster per encode and twice per decode on this desktop. Neither column is an iPhone or main-thread cost: the app keeps encoded envelopes and decodes only for a visible chart.

The Node totals include production schema parsing, object allocation and per-call timing overhead, and vary with machine load. Five isolated local runs at 5,000 encode had medians between 0.34 and 0.44 s while per-summary medians stayed within 3%. Treat these as indicative engineering costs, not budgets.

## Delivery counts

This runs the production `syncStoredStreamSummaries` loop against an in-memory store and a fake fetch that serves pre-encoded batches. It measures request counts, IDs requested and delivered bytes; its duration is local scan/parse/persist work, not network time.

| Scenario                          | 2,000                                     | 5,000                                      | 10,000                                        |
| --------------------------------- | ----------------------------------------- | ------------------------------------------ | --------------------------------------------- |
| Cold catch-up (empty cache)       | 20 requests / 2,000 IDs / 5.44 MB / 51 ms | 50 requests / 5,000 IDs / 13.61 MB / 82 ms | 100 requests / 10,000 IDs / 27.22 MB / 179 ms |
| Warm pass (all current)           | 0 requests / 0 IDs / 0 B / 18 ms          | 0 requests / 0 IDs / 0 B / 47 ms           | 0 requests / 0 IDs / 0 B / 89 ms              |
| One activity, new stream revision | 1 request / 1 ID / 3,933 B / 18 ms        | 1 request / 1 ID / 3,933 B / 41 ms         | 1 request / 1 ID / 3,933 B / 87 ms            |

The cold pass performs exactly `ceil(activities / 100)` stored-only requests, matching the existing [payload budget](../summary-sync-payload-budget.json). The warm pass issues no summary request and no re-encode for current records. A single changed stream revision re-requests only that activity. Activity bootstrap/delta pages are separate: at the default 100-item page size they are 20, 50 and 100 pages respectively for a complete bootstrap, and a warm changes poll stays at one page. These counts confirm the existing separate-batch design remains bounded at the #229 planning size; they are not deployed request counts.

## Reconcile existing evidence

- **In-repo budgets.** The [5,000-DTO payload budget](../summary-sync-payload-budget.json) reported 14,529,893 compact bytes and 50 batches for an equal-weight corpus. This run reports 13,601,406 bytes for a shorter-ride-heavy mixture. Same order and same batching; neither is a production library.
- **Browser persistence.** The [recorded Chromium run](../summary-sync-browser-verification.json) wrote and reopened 5,000 encoded records in 237.9 ms / 53.2 ms of IndexedDB work with a 10.3 MB origin delta on an M4 Pro. That is real browser storage overhead but a desktop browser, not an iPhone.
- **Replacement memory.** [#229's local Chromium measurement](https://github.com/wirhabenzeit/activitymap/issues/229#issuecomment-7676168662) recorded median peak JS heap growth falling from 44.5 to 23 MiB when replacing 5,000 stored cards with reusable summaries, with 256-key summary validation inside the transaction. It bounds the web replacement path only; it excludes native IndexedDB memory and does not establish a device budget.
- **Native refresh.** The [simulator benchmark](../ios-refresh-performance.md) measured 4,602 synthetic activities at 393.5 ms → 80.2 ms median for three warm refresh passes in Debug. It covers the SwiftData refresh path, not summary catch-up or storage growth, and is simulator Debug evidence.
- **Codec vectors.** The existing Swift golden-vector proof and this Swift run both require bit-identical round trips. Cross-language correctness is established; neither measures app memory.

## Production rollout reconciliation

The issue text and its linked evidence predate the move to Convex, so several #230 checklist items no longer describe current `main`.

- **Historical backfill run.** The recorded 2026-10-05 22:37 UTC run fetched 40/40 activities in 26 s with 7,325 remaining (about eight days) under the Postgres-era hourly Cloudflare job (#331, #334, #337). It was enablement evidence, not proof that the backlog cleared and not evidence about current storage.
- **Scheduling has changed.** `cloudflare/cron/src/jobs.ts` now schedules only `erase-revoked-athletes`. Postgres scheduling stopped in `7d491a2f` and the app ran without Postgres from `129ce3aa` (11 November 2026). Completion now belongs to Convex: `backend/convex/ingestionSweep.ts` runs a six-day sweep and `CONFIRM_LIMIT = 20` detail reads per hour for incomplete activities or recordings. The old hourly `backfill-activity-streams` route, its heartbeats and its health panel are not the current path, so #230's deployment, cron-auth and lease checks need restating against the Convex jobs before they can be verified.
- **Write path is per recording.** `backend/convex/recordingWorker.ts` publishes `recordingSummary(streams)`. `backend/recording/summary.ts` always attempts the compact envelope and falls back to the valid rounded arrays when the values cannot be represented. There is no application-side storage-format flag, no bulk converter and no reverse converter on current `main`; the Postgres conversion script was removed with the Postgres path in `129ce3aa` (11 November 2026).
- **Rollback semantics changed.** #230's "legacy writes, bounded reverse conversion, zero-compact-row check" sequence belonged to the Postgres JSONB flag. Today both representations are valid per row and readers accept both, so a mixed library is the normal compatible state rather than a failed conversion. The current safeguards are the per-recording legacy fallback plus dual-format readers. Restoring a bulk conversion or rollback tool would be new work, not a verification of existing tooling.
- **Documentation gap.** #230 links a "conversion/rollback runbook" to [compact-stream-summaries.md](../compact-stream-summaries.md). That document no longer contains conversion or rollback steps; the section was dropped in `39e78f1d` with the Postgres migration. This is a missing runbook, not evidence that rollback was tested.
- **Still unverified by the synthetic run.** Deployed versions, compact-write counts and job health were unrecorded on 14 December. The production check below records them; conversion counts no longer apply because there is no converter.

## Production check · 24 December 2026

Read-only, against the production Convex deployment and the GitHub deployment record. Only format names, sizes, statuses and timestamps were read out; no activity content was recorded. The procedure is in [compact-stream-summaries.md](../compact-stream-summaries.md#checking-stored-formats-in-production).

| Question                         | Observation                                                                                                                                                                             |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deployed versions                | Production web and the `Production Convex deploy` workflow both ran for `b55cd303`, the head of `main`, on 24 December 2026.                                                            |
| Stored summary format            | 16,000 of 16,000 sampled `recordings` hold `polyline-v1`, `algorithm_version` 1. None holds the legacy array format and none has a null summary.                                        |
| Sample                           | The 8,000 oldest (created 8–11 November 2026) and the 8,000 newest (11 November–24 December). The CLI reads at most 8,000 documents from either end.                                    |
| Not sampled                      | Recordings between the two samples. All of them were created on 11 November, during the import that followed the move to Convex, by the same writer. The table's total was not counted. |
| Stored summary size              | Mean 2,729 bytes of JSON per summary; median 2,832, p90 3,810, p99 4,255, largest 5,176.                                                                                                |
| Ingestion jobs                   | The newest 8,000 `ingestionJobs` are all `idle`; none is `failed` or `blocked`.                                                                                                         |
| Scheduled jobs (`jobHeartbeats`) | All six recorded jobs last succeeded within their interval: the hourly ones within the hour, the daily ones within the day.                                                             |

What this settles for [#230](https://github.com/wirhabenzeit/activitymap/issues/230):

- **Compact writes are real.** Every sampled production recording is compact, including each day's new activities up to the day of the check.
- **No conversion is outstanding.** Production data was written by the Convex writer from the start, so there are no Postgres-era array rows to convert, and the fallback to arrays was not taken in the sample.
- **The synthetic corpus is about the right size.** Its compact DTOs averaged 2,720 bytes at 5,000 activities (largest 4,776); stored production summaries, without the DTO's metadata, average 2,729 (largest 5,176). The synthetic payload and delivery counts are therefore a fair estimate for a real library of that size.

What it does not settle: the unsampled middle of the table, compressed transfer size over the deployed HTTP path, and web or native cache allocation on a device.

## Mixed-version risks (ADR 0001)

- Summary DTOs gained an optional `owner` field, and clients may send `X-ActivityMap-Expected-User`. Released iOS builds ignore the field and omit the header; pre-fix open web tabs also work but run none of the ownership checks until they load the updated bundle.
- Convex deploys independently. An updated web bundle against older Convex treats a missing `owner` as a capability gap and falls back to same-deploy REST; a present mismatch always fails closed. A `libraryVersion` change reloads open live tabs once.
- Compact summary delivery itself is additive: separate stored-only batches and new opt-in endpoints, with the demand endpoint retained. Mixed client versions can keep reading legacy endpoints while newer ones read compact DTOs, so summary delivery does not require an atomic client/server cutover.
- None of this is verified by a synthetic run. The open question is the deployed spread of client bundles and Convex versions, and whether old tabs have reloaded. Observe that in production rather than inferring it.

## Remaining gates

Still required by [#229](https://github.com/wirhabenzeit/activitymap/issues/229), none satisfied here:

- A named physical iPhone/iPad, OS, commit and Release build, with the library size and offline map/photo state recorded. Measure cold and offline opening, sync catch-up and reconnect, List filtering and scrolling, Map selection/rendering and Stats entry/return, with frame traces.
- Actual SwiftData disk growth and retained/peak memory for an approximately 5,000-activity library, repeated sync, revision invalidation and deletion/rebootstrap. Include repeated photo, detail and route browsing, and the #634 offline map retention, #639 session changes and #640 List/detail layouts.
- Agreed numeric budgets. This document accepts none.

Still required by [#230](https://github.com/wirhabenzeit/activitymap/issues/230) after the production check:

- Compressed transfer over the deployed HTTP path for one real library (bootstrap, delta and summary batches), and persistent web and native cache allocation. The native part is measured with #229.
- The delivery decision. The recommendation is to keep the separate background batches: 50 requests at 5,000 activities, none when warm and one per changed activity are bounded, production summaries are the size the synthetic run assumed, and nothing here justifies embedding summaries in bootstrap or delta.

No longer applicable: conversion and reverse-conversion counts, resumable checkpoints and the zero-compact-row rollback check. They described the Postgres storage flag; Convex has no converter and its readers accept both formats per recording.

## Limits

- Synthetic, structured fixtures; not a real activity distribution. No photos, route polylines, activity DTOs, places or map tiles.
- Desktop Node and macOS Swift, not a phone or tablet. No simulator was used, so there is no simulator-contention caveat but also no device or main-thread evidence.
- No network, TLS, CDN or deployed compression. Batch gzip/Brotli are local Node values.
- No IndexedDB or SwiftData write. Storage columns are JSONL and per-file allocation proxies, not database pages.
- No GC control and no memory result is reported for Node; the Swift peak RSS includes parsing the full vector file and is not app memory.
- Timing includes local load. Per-summary medians were stable; aggregate totals varied by about 15–20% between runs.
