# ADR 0002: One library writer per scope across web tabs

- **Status:** Accepted
- **Date:** 2026-12-13
- **Tracking:** [#647](https://github.com/wirhabenzeit/activitymap/issues/647) (C04 from [#645](https://github.com/wirhabenzeit/activitymap/issues/645) under [#636](https://github.com/wirhabenzeit/activitymap/issues/636))
- **Builds on:** [ADR 0001](0001-sync-owner-identity.md) ([#646](https://github.com/wirhabenzeit/activitymap/issues/646)). Owner checks decide _whose_ data may be written; this record decides _which tab_ writes it.
- **Coordinates with:** [#227](https://github.com/wirhabenzeit/activitymap/issues/227) (composed lifecycle coverage), [#651](https://github.com/wirhabenzeit/activitymap/issues/651) (C05, summaries lost on replacement)

## Context

Tabs of one browser profile share the `activitymap-sync-v1` IndexedDB database. The writer registry in `library-sync.ts` is per `QueryClient`, so it serializes writers inside one tab only. BroadcastChannel carried only invalidations. Every page commit overwrote the stored checkpoint unconditionally.

This lost data. Tab 1 is partway through a first bootstrap. Tab 2 opens, finds the incomplete checkpoint and calls `clearV1Scope`, erasing tab 1's pages, then closes. Tab 1 commits its remaining pages, catches up and marks the library complete. Its cursor stays valid, so the erased rows are never downloaded again. A unit reproduction on `runV1Sync` with one shared store left `['1', '3', '4']` of four activities, both before and after ADR 0001.

Other overlaps had the same cause:

- A live (Convex) commit stores `changesCursor: null` and a REST commit drops `live`, so a live tab and a REST tab forced each other into repeated full loads, each of which also discards cached summaries (C05).
- A live reload writes pages as incomplete, so a REST tab could clear them mid-load.
- A sign-out clear in one tab fenced only that tab's writer. Another tab with a page already in flight could write the departed account's rows back after the clear: the owner checks pass, because the rows belong to that scope.

## Options considered

1. **Web Lock per commit or per pass.** Serializes individual transactions, but a live load and a staged replacement span many store operations; another tab can still clear between them.
2. **Compare-and-swap on the checkpoint only.** Correct, but two live tabs would keep invalidating each other's sessions, and every tab still downloads the library.
3. **Leader election with a session-long Web Lock, plus checkpoint compare-and-swap (chosen).** One tab per scope runs the network sync; the compare-and-swap keeps the store correct whenever the election cannot be relied on.

## Decision

### 1. A writer lease per scope (`library-lease.ts`)

`OfflineSyncProvider` holds `navigator.locks` lock `activitymap:library-writer:<scope>` for as long as the tab is the scope's leader. Only the leader starts REST polling or a live session, and with them profile and photo downloads.

- A tab first asks with `ifAvailable`. If the lock is free it leads at once, so the only tab never briefly acts as a follower. Otherwise it follows and queues for the lock.
- **Followers** keep a local writer registration, so edit responses still commit through `requestLibrarySync`. A follower's sync pass asks the leader over the `activitymap:library-leader-v1` BroadcastChannel and waits for its result (60 s timeout), then refreshes its snapshot. Followers mirror the leader's sync status. Library rows never cross the channel; followers read IndexedDB after the existing commit broadcasts.
- **Polling follows visibility, not leadership.** The leader polls only while its own page is visible, and a hidden tab may keep the lock. Visible followers therefore forward their retry button, reconnects and becoming visible as ordinary requests. Their polling tick goes as a `periodic` request. The leader passes its own ticks and every `periodic` request through one gate, at most one poll per half interval, so the library is polled about once per interval while any tab is visible. In live mode a forwarded request also runs the profile and photo follow-ups.
- **Handoff.** A departing leader stops its writers and waits until their passes have settled (`waitForRetiredLibrarySync`) before the lock is released. The browser releases the lock when a tab closes, so a queued follower takes over and resumes from the stored checkpoint: incremental changes if the library is complete, a fresh bootstrap otherwise.
- **Freeze.** On the Page Lifecycle `freeze` event a leader gives up the lock at once, without waiting for cleanup that a frozen page cannot run, and queues again on `resume`.
- **Same-tab account switches** (A → B → A) wait for the tab's own departing lease rather than following it.

### 2. Checkpoint compare-and-swap (`v1-store.ts`)

`V1SyncState` gains an optional `revision`, renewed by every `applyV1SyncPage` commit, which returns the new token. Writers pass `expectedCheckpoint`, the token they last read or committed, and the commit transaction re-reads the stored checkpoint first. A mismatch aborts the whole transaction with `SyncCheckpointMovedError`. A missing checkpoint (`null`) differs from one written before revisions existed (`'unversioned'`), so a clear is always detected.

- `runV1Sync` restarts from the stored state after `SyncCheckpointMovedError`, at most three times per pass. A staged replacement whose base changed is discarded; the retry resumes the newer checkpoint.
- A fresh bootstrap clears the scope in the same transaction as its first page (`applyV1SyncPage(..., { reset: true })`), conditional on the checkpoint it read. A delayed first page therefore cannot erase a library another tab completed in the meantime.
- The live store records the token in `cursor()` and checks it on every `apply`. On a mismatch `startLiveSession` calls `onCheckpointMoved`, and the provider restarts the live session after one second instead of falling back to REST.
- `clearV1Scope`, used for sign-out and account deletion, stays unconditional. Because it deletes the checkpoint, any other tab's in-flight commit fails afterwards. This closes the sign-out gap.
- `commitActivityResponse` and photo and summary writes do not change the checkpoint and keep their existing guards.

## Browser support and fallback

- The Web Locks API is available in Chrome and Edge 69+, Firefox 96+ and Safari 15.4+, in secure contexts (HTTPS and `localhost`). BroadcastChannel is available wherever Web Locks is.
- Without `navigator.locks` (older browsers, or plain-HTTP LAN development), every tab leads, as before this change. The compare-and-swap still prevents lost or resurrected rows. The cost is duplicate downloads and, for two live tabs, repeated session restarts.
- IndexedDB unavailability is unchanged: there is no persisted library to coordinate.

## Consequences

- One network sync per library per browser profile, regardless of the number of open tabs.
- A tab handing over leadership aborts its own in-flight `requestLibrarySync` callers with an `AbortError`. A follower that becomes leader does the same. Edits already committed by then are unaffected.
- A follower's request fails after 60 s if the leader does not answer, for example if the leader is frozen without a `freeze` event. Its caller sees an ordinary sync error and can retry.
- iOS is unaffected. Its single-process store already has one writer.

## Verification

- `v1-sync.test.ts`: the interleaved bootstrap, a staged replacement racing a newer commit, a page arriving after another tab's clear, and a delayed first bootstrap page arriving after another tab completed the library. Each fails without its guard.
- `library-lease.test.ts`: election, a follower that never leads after stopping, handoff only after cleanup settles, freeze and resume, same-tab restart, the no-Web-Locks fallback, the shared polling gate, and follower requests (ordinary and `periodic`) reaching the leader over BroadcastChannel.
- `pnpm test:library-owner`, scenario _cross-tab writer lease, handoff and reopening (#647)_: two or more pages in one Playwright browser context share real IndexedDB. The leader is closed mid-bootstrap. A follower's request is forwarded to the leader and the commit reaches every tab. A hidden leader runs the poll a follower sends when it becomes visible. A requesting follower is closed mid-pass. The library is reopened offline and every record and the checkpoint are verified.
