# Phase 4.3 · Web keyboard, touch and row-menu accessibility

14 December 2026 · [#387](https://github.com/wirhabenzeit/activitymap/issues/387) · [#383](https://github.com/wirhabenzeit/activitymap/issues/383) · [#590](https://github.com/wirhabenzeit/activitymap/issues/590) · umbrella [#636](https://github.com/wirhabenzeit/activitymap/issues/636)

Baseline `main` [38e63cdd](https://github.com/wirhabenzeit/activitymap/tree/38e63cdd). This is **local synthetic browser evidence only**. It does not claim physical-device, iOS Safari, screen-reader or touch-hardware acceptance.

## Scope

The pass exercises the real web Map results table and List table with fixture activities, including the shared [activity row menu](../../src/components/list/activity-row-menu.tsx). It covers:

- pointer, `Shift+F10`, `ContextMenu` and emulated touch `contextmenu` invocation;
- Combine on and off, hidden selections, an unselected target, the active Map route, an independently inspected List detail and Map detail suppression;
- exact focus return to the originating row after Escape, and after Edit or Share dialogs close;
- the single-target Share payload beside a four-activity group;
- guest, denied-edit and routeless states;
- browser-owned links, fields and selected text inside a row;
- enlarged text, narrow width, landscape and RTL.

No native source, production configuration or GitHub issue was changed.

## Journeys

### Row menus on Map and List

The refreshed journeys open a row menu with right-click, `Shift+F10`, the `ContextMenu` key and a touch `contextmenu` event. Keyboard invocation focuses the first item; pointer and touch invocation does not. Escape returns focus to the live originating `<tr>` with `data-activity-id` equal to the target. Edit and Share opened from the menu return focus to that same row when their dialogs close.

Opening or dismissing the menu never changes `selected`, `combineSelections`, the highlighted Map route or the inspected List activity. The Map fixture hides activities 1 and 2 while keeping four picks; a menu on result 3 acts on that row while the complete hidden selection remains. The List fixture selects one row and opens a menu on a different, unselected row beside a four-activity group.

Share from a row menu contains exactly the targeted ID. The fixture asserts `activityIds: ['3']` before the request and again after retry; the four-activity group, hidden picks and active route never enter the payload. Guest mode removes Share and disables Edit with its reason; a denied write grant disables only Edit and keeps Download and Share; a routeless row disables Download and, in List, Show on map.

[`scripts/verify-list-inspection.mjs`](../../scripts/verify-list-inspection.mjs) owns the List keyboard/touch/enlarged/RTL matrix. [`scripts/verify-sharing-selection.mjs`](../../scripts/verify-sharing-selection.mjs) owns the Map/List group comparison, payload and permission gates.

### Browser-owned targets inside a row

The row handler must not replace the browser menu for a link, an input/select/textarea or selected text. The browser suites add a link and a text field to a real fixture row and dispatch `contextmenu`; both keep their default action and open no row menu. For selected text, the probe walks past whitespace-only, hidden, link/field, off-screen and nonselectable (`user-select: none`) candidates, then asserts a non-empty selection before dispatching. A regression prepends a `user-select: none` span and `.sr-only` text to the row, so a visible rect alone cannot satisfy the probe. A non-collapsed text selection inside the row keeps the browser menu. A plain row target still suppresses the browser menu and opens the application menu. This verifies the guard in [data-table.tsx](../../src/components/list/data-table.tsx#L700) without changing product code.

### Enlarged text, narrow width and RTL

The row menu is checked at:

| Viewport    | Text | Direction | Result                                                    |
| ----------- | ---- | --------- | --------------------------------------------------------- |
| 1024 × 768  | 200% | LTR       | all actions inside the viewport                           |
| 390 × 844   | 200% | LTR       | all actions inside the viewport, menu scrolls when needed |
| 844 × 390   | 100% | RTL       | all actions inside the viewport, exact focus              |
| 1440 × 1000 | 100% | LTR       | pointer and touch checks                                  |

Each case samples the settled menu, asserts the menu and every item are inside the viewport, and returns exact focus to the originating row on Escape. The existing accessibility fixture still passes its eight-viewport action matrix, including 200% text, 170% RTL and reduced motion.

### Touch emulation

The browser context has `hasTouch` enabled. A short `touchscreen.tap` on a row keeps the existing row behaviour (open Map detail or List inspection). A `contextmenu` event with `pointerType: "touch"` opens the same row menu. A `touchstart`/`touchend` pair without `contextmenu` does **not** open a menu, confirming that no custom long-press timer was added. This emulates the event Android Chrome sends after a long press; it is not a physical long-press result.

Default menu items measure about 32 px high. That clears the 24 px WCAG 2.5.8 minimum asserted by the touch journeys, but it is below the 44 px comfortable target used elsewhere in the app. Physical touch comfort remains part of #387/#590.

## Defects fixed

1. **Map row menu overflowed the viewport at enlarged text.** At 390 × 844 with 200% text, a keyboard anchor reported the row's bottom at 876 px, below the 844 px viewport. Radix anchored the menu below it at y 574, so the 300 px content ended at 874 px. The menu now clamps the anchor inside the viewport, opens above an anchor in the lower half, and caps its height to the space on the chosen side with internal scrolling. [`activity-row-menu.tsx`](../../src/components/list/activity-row-menu.tsx) owns this fix.
2. **The browser harness could not compile its own workspace.** [`browser-harness.mjs`](../../scripts/quality/browser-harness.mjs) copied the fixture checkout below the dot-directory `.quality`. Next 16's development watcher never completed the first route compile there, so every local run timed out. The owned copy now lives in an OS temporary directory. The previously documented `pnpm test:browser …` commands run normally again.

## Evidence

Ran against an owned fixture server on an ephemeral loopback port; the harness blocks remote hosts and non-GET/API requests by default.

```text
pnpm test:browser list sharing accessibility
```

| Suite           | Result | Evidence                                                      |
| --------------- | ------ | ------------------------------------------------------------- |
| `list`          | pass   | all List keyboard, row-menu, touch, enlarged and RTL journeys |
| `sharing`       | pass   | Map and List group, row-menu, payload and permission journeys |
| `accessibility` | pass   | eight viewports, action availability, focus and filter states |

Chromium `160.0.8195.19`, Playwright Core `1.66.0`, headless. Local artifacts are under `output/quality/browser/<timestamp>/`; representative captures are kept beside this note:

![Enlarged Map row menu at 390 × 844](phase4-map-row-menu-390.png)

![Enlarged List row menu at 390 × 844](phase4-list-row-menu-390.png)

![RTL List row menu at 844 × 390](phase4-list-row-menu-rtl.png)

## Limits and gaps

- **No physical device or assistive technology.** VoiceOver/TalkBack/Narrator traversal, reading order, announcements, contrast, magnification and real touch comfort are still unverified. Physical iOS evidence belongs to #590; the dedicated accessibility pass belongs to #387.
- **No iOS Safari.** iOS Safari does not send `contextmenu` for a long press, so the web row menu is not reachable by that gesture there. No custom long-press timer was added because it would compete with scrolling and text selection. The visible row and detail actions remain available.
- **Touch is emulated.** Playwright cannot reproduce an OS long-press. The test exercises the browser event path and the absence of a custom timer, not device timing or haptics.
- **Local Chromium only.** Firefox, WebKit, Windows High Contrast and browser zoom/screen-reader combinations are not covered.
- **Synthetic data.** The Map results table is rendered by the real component with fixture rows rather than live map picking, and share responses are mocked.
- **No merge, deploy or production check.** This pass does not watch CI, merge the pull request or alter production.

Related open work stays with #383 (first-use discoverability and compact metric meanings), #196 (capability matrix and repeat matched journeys), #387 (assistive technology and device accessibility) and #590 (release device acceptance).
