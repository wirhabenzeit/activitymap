# ActivityMap iOS mockup

The SwiftUI client supports mobile sign-in and local-first activity synchronization. Sign in to bootstrap activities and photo metadata into SwiftData; the map and list then read that cache. Sample activities are used only by Xcode previews.

Matched places and visits arrive with activity sync and are saved in the same
SwiftData transaction as their activity and sync cursor. Complete results are
available offline. Empty replacements remove prior visits, and a changed matching
version hides outdated results until refreshed. Existing caches stage one fresh
bootstrap when the server first advertises this support; a failed refresh keeps
the prior completed library. See [matching synchronization](../../docs/on-demand-places.md#synchronizing-matched-places-to-web-and-ios).

## Run it

1. Use Xcode 27 or newer. The app runs on iOS 26 or newer; Xcode 27 is needed to compile optional iOS 27 APIs.
2. Copy `Config/Local.xcconfig.example` to `Config/Local.xcconfig`.
3. Optionally set `MAPTILER_KEY` in the local file for Outdoors and Satellite. Other styles need no key.
4. Open `ActivityMap.xcodeproj` and run the `ActivityMap` scheme.

Swift Package Manager pins the MapLibre globe prerelease `2026.11.2-globe` exactly in the project and `Package.resolved`. Local Xcode state and credentials are intentionally ignored.

## Activity action accessibility tests

`ActivityMapUITests/ActivityActionUITests` exercises the production scrolling
activity detail through the real accessibility automation interface. Run it on
an iPhone and an iPad simulator with the same command below, replacing the
suite name with `ActivityMapUITests/ActivityActionUITests`.

Its three journeys cover seven layouts/states (standard, accessibility3 text,
no GPS, summary geometry, dark, landscape and RTL), meaningful action names,
disabled route reasons, 44-point targets, ordering after recorded details,
native GPX sharing, repeated cancellation, leaving detail during sharing,
iPad popover anchoring, cached sampled elevation and summary invalidation.
The sampled-elevation journey asserts the actual exported XML and zero stream
requests. Fixture telemetry observes real export files and the native share
presenter while UIKit hides background accessibility during its modal.

The DEBUG-only fixture uses synthetic activities, an in-memory store and
isolated display preferences. It does not restore authentication or download
anything. It writes only synthetic diagnostics to a unique temporary path
provided by the test. The full native profile includes all three journeys. The
PR profile selects the native sharing/cancellation journey alongside all selected
API error-fact, editing, sync and display-preference suites.

These journeys replace `RenderedActivityActionTests`' hosted accessibility
traversal: the iOS 27 hosted tree omitted all SwiftUI nodes even though screenshots
showed the complete rows. No accessibility assertion is skipped or replaced by
OCR. Verify three executed UI tests and zero failures/skips in the result bundle.
This simulator evidence supports #387; it does not certify live VoiceOver or
physical-device acceptance.

## Row menu UI tests

`ActivityMapUITests/ActivityRowMenuUITests` exercises the production row menu
through physical long presses on Map and List, with Combine both off and on. It
checks Edit, Export GPX and the List-only Show on map command; that Edit opens
the pressed row while another route stays active; and that the native GPX share
sheet presents the pressed row's file and removes it on dismissal. After every
step it verifies the active route, selection, inspection, map results detent,
tab and pending camera request are unchanged, and a normal List row tap still
inspects without changing map focus.

The DEBUG-only fixture reproduces the two-activity state the retired app-hosted
test expected and writes synthetic export/store telemetry to a unique temporary
path. Run it like the other UI suites:

```sh
xcodebuild test -project ios/ActivityMap/ActivityMap.xcodeproj -scheme ActivityMap \
  -configuration Debug -destination 'platform=iOS Simulator,id=<SIMULATOR_UDID>' \
  -parallel-testing-enabled NO -only-testing:ActivityMapUITests/ActivityRowMenuUITests \
  CODE_SIGNING_ALLOWED=NO
```

This replaces `RenderedActivityListTests.rowContextMenuEditsAndSharesWithoutChangingFocus`,
whose hosted accessibility traversal returned no element on iOS 27.2; its Map
Combine case also still expected the pre-#407 "Remove … from selection" label.
The replacement keeps the file-content, pressed-row, focus and selection checks;
XCUI cannot invoke a VoiceOver custom action directly, so physical VoiceOver
acceptance remains with #387. See
[docs/validation/native-row-menu-2026-12-14.md](../../docs/validation/native-row-menu-2026-12-14.md).

## Map photo UI tests

The three map-photo interaction journeys run in `ActivityMapUITests/MapPhotoUITests`
through XCTest's UI automation runner. They cover the layers toggle, pin-to-thumbnail
zoom, gallery paging and nearby activities, native viewer presentation/dismissal,
results preservation, filtering/deletion, and the activity handoff without changing
route selection. The app-hosted cache and map-policy unit tests remain separate.

Run from the repository root using a simulator UUID from `xcrun simctl list devices`:

```sh
xcodebuild test -project ios/ActivityMap/ActivityMap.xcodeproj -scheme ActivityMap \
  -configuration Debug -destination 'platform=iOS Simulator,id=<SIMULATOR_UDID>' \
  -parallel-testing-enabled NO -only-testing:ActivityMapUITests/MapPhotoUITests \
  CODE_SIGNING_ALLOWED=NO
```

The runner launches a DEBUG-only fixture with generated photo bytes and an inline
map style. It bypasses authentication/sync, uses in-memory persistence, and clears
only its dedicated temporary image-cache directory at startup. No real account,
Mapbox token, or backend is needed. The placeholder token can produce Mapbox billing
warnings; it does not prevent the inline style from rendering. The fixture and its
launch argument are absent from Release builds.

These scenarios previously traversed SwiftUI's accessibility objects from hosted
unit tests. On the iOS 27 simulator that run exposed no accessibility children or
frames, despite visibly rendering the controls. A real UI automation session
initializes and queries that tree. Do not restore the traversal, enable private
accessibility APIs, or skip the interactions when discovery fails. Verify that the
result actually contains three executed tests; an invalid Swift Testing method
filter can report success with zero tests.

## TestFlight releases

Publish a GitHub Release with a tag such as `ios/v1.0.0` or
`ios/v1.0.0-beta.2`, targeting the commit you want testers to receive. Both full
releases and prereleases trigger [the TestFlight workflow](../../.github/workflows/testflight.yml).
Draft releases and tags without a published release do not trigger an upload.
Web releases without the `ios/v` prefix are ignored.

The workflow builds the exact tagged commit on the `xcode-27` runner, a GitHub-hosted image: the repository has no self-hosted runners, so each job gets a fresh VM and nothing persists between pull-request checks and the signing job (#487). It signs the archive itself with the distribution identity and profile (an unsigned archive would drop the app's entitlements) and checks the signed app's Associated Domains entitlement before exporting. The numeric
tag version becomes the app version; `100 + github.run_number` and
`github.run_attempt` form the build number (for example `101.1`). A rerun gets a
new build number. Do not move published tags; publish another prerelease tag to
ship fixes. Apple processes the upload before the workflow copies the GitHub
release body into TestFlight's **What to Test**, prefixed with its tag and commit.
The existing **Internal Testing** group has automatic distribution enabled.
External beta review and public App Store submission are separate operations.

### First App Store release

Tag the release `ios/v1.0.0`. The numeric part becomes `CFBundleShortVersionString`, so betas (`ios/v1.0.0-beta.N`) and the final tag share version 1.0.0, and each upload gets its own build number (`100 + run_number`, then `.run_attempt`), which only grows. Submit a build that has already passed external TestFlight, and cut the final tag from that same commit rather than from a later `main`. Version 1.0.0 may be submitted to App Review more than once; only the build changes.

The Actions summary links to the accepted build, and the `testflight-*` artifact
contains `source.json`, toolchain information, and archive/upload logs for 14 days.
Signing material is never included in that artifact. If processing times out,
check TestFlight before rerunning: the upload may have succeeded already.

One-time setup uses a GitHub environment named `testflight`, restricted to
release tags matching `ios/v*`, with these environment secrets:

| Secret                          | Value                                                                                                                                  |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `IOS_DISTRIBUTION_P12_BASE64`   | Base64-encoded Apple Distribution identity, including its private key                                                                  |
| `IOS_DISTRIBUTION_P12_PASSWORD` | Password protecting that P12                                                                                                           |
| `IOS_PROVISION_PROFILE_BASE64`  | Base64-encoded App Store profile for `page.dominik.activitymap`, containing the same certificate and the Associated Domains capability |
| `APP_STORE_CONNECT_KEY_ID`      | Dedicated App Store Connect team API key ID                                                                                            |
| `APP_STORE_CONNECT_ISSUER_ID`   | Team API issuer ID                                                                                                                     |
| `APP_STORE_CONNECT_PRIVATE_KEY` | The downloaded `.p8` key, including PEM headers and newlines                                                                           |
| `MAPTILER_KEY`                  | Optional public MapTiler key for Outdoors and Satellite                                                                                |

The API key needs the **Developer** role for uploads and beta-build metadata.
Team API keys apply across the team's apps; they cannot be restricted to one app.
The distribution identity/profile performs signing, so the API key does not need
certificate-management permissions. Credentials are installed into an ephemeral
runner Keychain and removed in an `always()` cleanup step. Renew the distribution
certificate/profile before expiration, and replace the corresponding secrets.

The app declares only exempt/platform encryption with
`ITSAppUsesNonExemptEncryption = NO`, matching its HTTPS, Keychain, and platform
authentication usage. Reassess that declaration if encryption behavior or SDKs
change. The location-purpose declaration is required by the linked map SDK even
though ActivityMap does not request live location.

Local workflow checks:

```sh
python3 -m unittest discover -s scripts/testflight -p 'test_*.py'
ruby scripts/testflight/test_auth.rb
bash -n scripts/testflight/signing.sh scripts/testflight/upload.sh
```

## App icon

`ActivityMap/AppIcon.icon` is the editable Icon Composer source. The synchronized
app folder includes it in the target, and `Config/Base.xcconfig` selects `AppIcon`
for both Debug and Release. Xcode compiles the native appearance variants.
See [the shared icon workflow](../../docs/app-icon.md) to edit the design and
regenerate the web assets.

The app target currently uses development team `DX96FWY9AX` for physical-device signing. Choose another team in Signing & Capabilities if that team is unavailable to you. Simulator tests do not require signing.

## Legal pages, privacy and Strava branding

The Privacy policy, Terms and Support pages are public web pages served by the deployment (`/privacy`, `/terms`, `/support`; sources under `src/app/(legal)/`, paths and contact address in `src/lib/legal.ts`). **About ActivityMap** (top-right avatar, Settings sheet, About) links to them through `Support/LegalLinks.swift`, resolved against `ACTIVITYMAP_API_BASE_URL`, so a device build opens `https://activitymap.cc/privacy`. Use the same URLs in App Store Connect.

`ActivityMap/PrivacyInfo.xcprivacy` declares the collected data types, no tracking, and the required-reason APIs; the App Store Connect questionnaire answers and how they were derived are in [docs/app-store-privacy.md](../../docs/app-store-privacy.md). Re-run Xcode's privacy report on every archive.

Strava's brand rules are followed as follows: the unmodified "Connect with Strava" button; the unmodified "Powered by Strava" logo (`Assets.xcassets/PoweredByStrava.imageset`, orange in light and white in dark) beside the connect prompt and in About, small and apart from the app name; and activity links labelled exactly "View on Strava" in bold.

## Deployment configuration

The app talks to an ActivityMap deployment over `/api/v1`. It never holds a database credential or a Strava token, so pointing the app at an environment means pointing it at a deployment; that deployment owns its own database.

`Config/Base.xcconfig` declares the values, `Config/Local.xcconfig` overrides them locally, and `Info.plist` surfaces them to `Networking/APIConfiguration.swift`:

| xcconfig value                     | Default                                                                                  | Purpose                                                                                                         |
| ---------------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `ACTIVITYMAP_API_BASE_URL`         | Simulator: `http://localhost:3000`; device: `https://activitymap.cc`                     | The deployment to call                                                                                          |
| `ACTIVITYMAP_AUTH_CALLBACK_SCHEME` | `activitymap`                                                                            | Registered in `CFBundleURLTypes`; what `ASWebAuthenticationSession` watches for on the simulator and Dev builds |
| `ACTIVITYMAP_AUTH_REDIRECT_URI`    | Simulator: `activitymap://auth/callback`; device: `https://activitymap.cc/auth/callback` | Where mobile sign-in returns its one-time code (see Universal-link sign-in)                                     |
| `ACTIVITYMAP_ASSOCIATED_DOMAIN`    | `activitymap.cc`                                                                         | Domain in the app's Associated Domains entitlement and in the device redirect URI                               |

Note that `//` starts a comment in xcconfig, so URL separators are composed from `$(SLASH)` rather than written literally.

`Info.plist` is preprocessed (`INFOPLIST_PREPROCESS`), and only the **Debug** configuration defines `ACTIVITYMAP_ALLOW_LOCALHOST_HTTP`, which adds one narrow App Transport Security exception permitting insecure HTTP loads to `localhost`, so Debug builds can reach a local `pnpm dev` server. Release builds carry no App Transport Security exception. Running against a device on the LAN needs its own exception or an HTTPS tunnel.

### Install ActivityMap Dev on your iPhone

```sh
scripts/install-dev-iphone.sh                   # first paired, unlocked iPhone
scripts/install-dev-iphone.sh --device "NAME"   # or a UDID
scripts/install-dev-iphone.sh --build-only      # build and verify without installing
scripts/install-dev-iphone.sh --release         # optimized Dev app for performance review
```

This builds the current checkout (Debug, production server) as **ActivityMap Dev**, `page.dominik.activitymap.dev`, with the DEV-badged icon and the `activitymap-dev://auth/callback` sign-in scheme. It installs beside the TestFlight app and never replaces it: the script refuses any other bundle ID. The build overrides `ACTIVITYMAP_BUNDLE_ID_SUFFIX`, `ACTIVITYMAP_DISPLAY_NAME`, `ACTIVITYMAP_APP_ICON` and `ACTIVITYMAP_AUTH_CALLBACK_SCHEME`; their `Base.xcconfig` defaults keep Release and TestFlight builds as `page.dominik.activitymap`.

Use `--release` when judging animation and navigation responsiveness on the phone. The default Debug build disables Swift optimization and can exaggerate chart preparation pauses. The optimized build keeps the same Dev identity, icon, sign-in scheme and production server.

Worktrees have no ignored `Local.xcconfig`, so the script takes the MapTiler key from `MAPTILER_KEY` in the environment, else `IOS_MAPTILER_KEY` in `.env.development.local` (this checkout, then the main one), else the main checkout's `Local.xcconfig`. Use the iOS key there, not the web's `NEXT_PUBLIC_MAPTILER_KEY`: that one is restricted to browser origins, and MapTiler refuses it from the app with `403 Key usage restricted`, which leaves Outdoors and Satellite blank. It stops if the built app would have no token, because the map would be blank. Production's `MOBILE_AUTH_REDIRECT_ALLOWLIST` must include `activitymap-dev://auth/callback`.

Running the plain `ActivityMap` scheme on a device from Xcode builds `page.dominik.activitymap`, which replaces the TestFlight app. Use the script instead.

Stats opens chart detail as a focus page using the full available content width beside filters (#353), growing the tapped card into the page in place: one chart widens, gains its detail controls and takes on sport colours on a single clock, and Back shrinks it into its dashboard slot. Reduce Motion cross-fades. On iPhone, Back and the chart title take over the single blue header, with Filters available and account access kept on the dashboard; Back restores the Map/List/Stats controls and dashboard scroll position. Regular iPad windows retain the global shell header, with Back and the chart title above the focused content. The filter panel and header stay stationary during expansion and Back; only the chart content column participates in the zoom. The dashboard stays mounted, and Back restores its scroll position, metric choices and cached calculations. Regular windows retain the 52pt filter rail across Map, List, Stats and Stats focus; the filter button expands it into a 320pt panel. The panel sits beside one-column content and floats over List plus detail when needed. Opening List detail collapses an expanded column to the rail; closing detail leaves it collapsed (#354). Narrow portrait windows and accessibility text sizes use the filter sheet, including while focused. Phone landscape uses the same standard sheet at full height. A focused Stats page stays open through resizing until Back or a destination switch. Explicit inline preview hosts retain the original expansion layout.

The phone filter sheet has one height, 40% of the screen, and is never full height. It keeps the system's Liquid Glass but not glass's press stretch, which made the whole sheet bounce under every tap: the sheet removes that interaction from its own view before it appears. Changing the sheet's background effect instead cost either the look or the slide-in: presented with a material, which installs no stretch, and swapped for glass once on screen, it slid in in another colour; swapped before it appeared, it jumped to its height without sliding. Reduce Motion and some accessibility settings turn the stretch off, so check presses with them off. The result count is its subtitle and Reset and Close are in its toolbar. A text or place filter shows as a chip at the top of the form only while it is on; its cross removes it, and a place's name opens its details. The map, list and Stats stay usable behind the sheet: you can scroll, pan and switch tabs with filters open. Opening an activity or picking routes on the map closes the sheet so the detail or results take the screen. Over the map's route results, which present the sheet themselves, the map stays usable too; a map tap that changes or clears the results closes the sheet with them, and the shell records that so Filters opens again. Phone landscape and accessibility text sizes use the full-height sheet. The iPad rail shows a text-filter button only while a text or place filter is on.

Search lives in the browsing header, beside Filters: `[Filters] [Search]  destination  [avatar]`. Phone portrait shows the destination as a menu (Map ⌄) to make room; landscape and iPad keep the Map/List/Stats tabs. The app draws this bar itself at every size: UIKit's bar re-laid out the controls while the header turned into a search field, so controls jumped and the field snapped to the centre. Search turns the header into a field and a close button: the other controls fade out first, then the field grows out of the search button. Closing reverses it, and the typed text clears only after the fade.

Search matches an activity's name, ignoring case but keeping accents as the web filter does (the shared parity fixtures), or the name of a place it visited, ignoring case and accents as place search does. The text filter uses the same rule, so a count shown in search holds once applied. The web text filter still matches names only. On Map and Stats a panel drops below the header with up to four activities (sport, date, distance, climb, and "via" the matching place where the name didn't match) and three places (type, elevation, visits). Picking a result selects, like tapping routes on the map: an activity selects its route and opens its detail; a place selects every activity that visited it, fits them and pins the place. If the filters hide all of them, the map flies to the place and pins it; a map tap removes the pin. Long-press a place for **Filter to this place**. The panel's last row, and the keyboard's Search key, apply the text as the text filter; with a text filter already on, the row offers to replace it and to clear it. On the Map the camera then fits the filtered routes; Stats stays put. On List there is no panel: the rows narrow as you type, and **Filter** beside the match count makes the narrowing the text filter. Closing search restores the list. Search is transient: acting on a result (picking one, **Show on map**, **Filter**) or leaving the tab ends it. Inside the List it survives a pushed detail and Back, and selecting rows, without bringing the keyboard back.

Search takes over on the phone: it closes the Filters sheet, and the map's route results step aside until search closes without a pick. While searching, Filters fades out with the other controls, so it cannot open a sheet under the keyboard. Beside the iPad filter sidebar, search, filters and the results side panel stay open together. Camera moves from search wait until the header has finished closing: a move started while the keyboard and header animate out was held until the next map gesture.

Pushed List details replace the browsing header with a single blue Back/title/Previous/Next bar. Back restores the browsing header. Side-by-side List details on iPad retain the browsing header. Wherever the filter rail or panel is shown, List keeps the full-width browsing header above it like Map and Stats; a pushed detail's Back/title bar then sits in the List column below it.

### Run on a physical iPhone

The simulator shares the Mac's `localhost`; an iPhone's `localhost` is the phone. `Config/Base.xcconfig` now sends simulator builds to the local server and physical-device builds to the production HTTPS deployment:

```xcconfig
ACTIVITYMAP_API_BASE_URL[sdk=iphoneos*] = https:$(SLASH)$(SLASH)activitymap.cc
```

Run the `ActivityMap` scheme on the connected iPhone in Xcode. The app target has a development team for signing; select your own in Signing & Capabilities if needed. The phone needs internet access to reach production. Its activity cache and session are scoped to this server URL, so it signs in and syncs independently of the simulator's local-server account.

Production moved to `https://activitymap.cc`. Builds using this default treat it as a new cache scope, so the first launch needs a network connection to verify the existing session and download activities again. The Keychain token is retained and can be restored against the same production database; an expired session still requires sign-in. An explicit `Local.xcconfig` override takes precedence over the new default. Keep the old host's API available for installed builds until those clients have migrated.

The production Vercel project's **Production** environment must set `MOBILE_AUTH_REDIRECT_ALLOWLIST=https://activitymap.cc/auth/callback,activitymap://auth/callback,activitymap-dev://auth/callback` (the https link is what current device builds use; the custom schemes serve builds already installed and the Dev build), have Strava sign-in enabled, and serve `/api/v1` on that HTTPS host. This Vercel setting is not stored in Git; after adding or changing it, redeploy Production for the server to read it. If sign-in fails with `redirect_not_allowed`, check this setting first. Vercel Preview also supports Strava after the [Preview Strava setup](../../docs/preview-strava-login.md).

To test the Mac's local backend from an iPhone instead, use an HTTPS tunnel with a stable hostname and override the device setting in the ignored `Config/Local.xcconfig`. Add the tunnel host to Better Auth's `allowedHosts` in `src/lib/auth.ts`, set `BETTER_AUTH_URL` consistently, and register the tunnel callback host in the Strava OAuth application. The local server also needs the variables under **Local sign-in setup** below. Direct `http://<Mac LAN IP>:3000` does not work with this client: `APIConfiguration` rejects non-local HTTP and the app's transport policy only excepts `localhost`.

### Install an interactive simulator build

Build with normal signing for simulator sign-in. Do **not** install an app built with `CODE_SIGNING_ALLOWED=NO` from the gallery/test workflow for interactive review: it lacks the simulator application entitlement required by Keychain and sign-in fails with status **-34018**. Keep interactive builds in separate DerivedData so a later gallery build cannot replace the signed app.

```sh
xcodebuild build -project ios/ActivityMap/ActivityMap.xcodeproj \
  -scheme ActivityMap -configuration Debug \
  -destination 'platform=iOS Simulator,name=iPad Pro 11-inch (M5)' \
  -derivedDataPath /tmp/activitymap-ipad-signed-build
xcrun simctl install booted /tmp/activitymap-ipad-signed-build/Build/Products/Debug-iphonesimulator/ActivityMap.app
xcrun simctl launch --terminate-running-process booted page.dominik.activitymap
```

Use the intended simulator's UDID instead of `booted` when more than one simulator is running. Reinstalling the signed build fixes this packaging error without deleting app data or resetting the simulator Keychain.

## Local sign-in setup

Native sign-in works against an explicitly configured local server. Preview sign-in requires the [Preview Strava setup](../../docs/preview-strava-login.md). Native Preview sign-in additionally needs `MOBILE_AUTH_REDIRECT_ALLOWLIST` in the Preview environment.

Set these in the repository's `.env` or `.env.local`. `.env.example` is documentation only, so uncommenting a line there configures nothing:

| Variable                                                     | Why                                                                                                                                            |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `MOBILE_AUTH_REDIRECT_ALLOWLIST=activitymap://auth/callback` | Must match the app's `ACTIVITYMAP_AUTH_REDIRECT_URI` (the simulator's custom scheme locally); matched on exact protocol, host, and path prefix |
| `ACTIVITYMAP_EXTERNAL_EFFECTS=enabled`                       | Without this the Strava OAuth provider is never registered and sign-in cannot start                                                            |
| `AUTH_STRAVA_ID`, `AUTH_STRAVA_SECRET`                       | The Strava OAuth application credentials                                                                                                       |
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`                      | Session signing, and the trusted-origin fallback                                                                                               |

Be aware of what the second one turns on: with external effects enabled, the local server makes real Strava API calls and real Strava writes, and any webhook or cron route you invoke acts against live data. That is why the default everywhere except production is `disabled`. Enable it deliberately, for a sign-in session you are actually testing.

The bundle identifier is `page.dominik.activitymap` and is deliberately stable, because a registered URL scheme and any future universal link both depend on it.

## Universal-link sign-in

Device builds return from Strava sign-in through `https://activitymap.cc/auth/callback` instead of the `activitymap://` custom scheme (issue #482). Any installed app can register a custom scheme and read the one-time code from it; an https link goes only to the app that the domain's `apple-app-site-association` file names. Four things must agree, and `src/lib/ios-sign-in-config.test.ts` checks them side by side:

- `public/.well-known/apple-app-site-association` lists `DX96FWY9AX.page.dominik.activitymap` under `webcredentials` and is served as `application/json` without a redirect (headers in `next.config.js`).
- `ActivityMap/ActivityMap.entitlements` carries `webcredentials:$(ACTIVITYMAP_ASSOCIATED_DOMAIN)`.
- `Config/Base.xcconfig` sets the device redirect to `https://$(ACTIVITYMAP_ASSOCIATED_DOMAIN)/auth/callback`; `AuthController` then uses `ASWebAuthenticationSession`'s `.https(host:path:)` callback.
- The server allows that URL in `MOBILE_AUTH_REDIRECT_ALLOWLIST`, and `/auth/callback` exists as a real page for anyone who opens the link outside the app.

The simulator and the Dev build keep the custom scheme: a local server has no associated domain, and the Dev build installs beside the TestFlight app under another bundle identifier.

The server additionally binds each callback to the `/api/v1/auth/mobile/start` request that began it. `start` sets a signed, HttpOnly attempt cookie; `callback` issues a code only when that cookie matches the `state`, `code_challenge` and `redirect_uri` on the callback URL and the browser session was created after the attempt started. A session that was already signed in on the web is therefore never handed to a crafted callback URL (`src/server/auth/mobile-attempt.ts`).

### Before the first release that uses it

1. **Allow the link on the server first.** Add `https://activitymap.cc/auth/callback` to Production's `MOBILE_AUTH_REDIRECT_ALLOWLIST`, keeping the custom schemes, and redeploy. A build that asks for an unlisted redirect fails with `redirect_not_allowed`.
2. **Enable Associated Domains on the App ID.** In the Apple Developer portal, App ID `page.dominik.activitymap` > Capabilities > Associated Domains. Then **regenerate the App Store provisioning profile** and replace the `IOS_PROVISION_PROFILE_BASE64` secret. The release workflow now fails early, with that explanation, when the profile lacks the entitlement.
3. **Check the AASA file is live**: `curl -i https://activitymap.cc/.well-known/apple-app-site-association` returns 200, `content-type: application/json` and the JSON above. Apple caches it through its CDN, so allow time after the first deploy.
4. **Prove it on a TestFlight build on a real device** before submitting to the App Store: sign in, sign out, sign in again, and cancel the sheet. A simulator cannot exercise associated domains. If sign-in never returns to the app, one of the four items above is wrong.

## Sign-in through the installed Strava app

When the Strava app is installed, `AuthController` hands the sign-in to it (issue #305), following [Strava's documented iOS route](https://developers.strava.com/docs/authentication/): `canOpenURL` on `strava://oauth/mobile/authorize` (`strava` is in `LSApplicationQueriesSchemes`), then opening that URL. Strava 75.0 or later is needed; otherwise, or when anything about the handoff is unavailable, the system web sign-in above runs unchanged.

Strava returns to the _app_, so none of the web flow's cookies exist. The transaction is anchored on the server instead:

1. `POST /api/v1/auth/mobile/strava/attempt` registers the attempt's `state` (stored only as a hash) and PKCE challenge, and returns the `strava://` URL to open. Any failure, including `503` where `STRAVA_APP_REDIRECT_URI` is not set, means "use the web sign-in".
2. Strava returns `code`, `scope` and `state` to `ACTIVITYMAP_STRAVA_APP_REDIRECT_URI`: on a device the universal link `https://activitymap.cc/auth/strava` (an `applinks` entry in the AASA file and the entitlements); in the simulator the custom scheme, which never meets the Strava app.
3. `POST /api/v1/auth/mobile/strava/complete` presents them with the PKCE verifier. The server consumes the attempt exactly once, checks the verifier, exchanges the code with the client secret and signs the athlete in through the same Better Auth account linking as the web callback (`src/server/auth/strava-app-sign-in.ts`), then returns the same bearer session as `/exchange`. No browser session is involved, so nothing ambient can be handed out (#482).

A code taken from a hijacked redirect is useless without the verifier, which never leaves the app.

| Situation                                                             | Behaviour                                                                                                         |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Strava not installed, handoff not configured, offline, launch refused | Web sign-in, with a fresh `state` and PKCE pair; no attempt is left waiting                                       |
| Approved in Strava                                                    | Return handled warm (`onOpenURL`); scopes actually approved are recorded as on the web                            |
| Declined in Strava (`access_denied`)                                  | Returns quietly to signed out                                                                                     |
| Back to ActivityMap without approving                                 | `applicationDidBecomeActive` waits a 2 s grace for a return, then ends the attempt quietly                        |
| App killed while in Strava (cold return)                              | The verifier lived only in memory, so the return matches no attempt and is ignored; the person taps Connect again |
| Wrong-`state`, duplicate or forged return                             | Ignored; a waiting attempt is untouched                                                                           |
| Sign out, delete account or a new sign-in while waiting               | The waiting attempt ends; a late return is ignored                                                                |
| Server rejects the code or Strava is unavailable                      | Error shown; the next attempt uses the web sign-in, then returns to trying the Strava app                         |

### Before the first release that uses it

1. **Server:** set `STRAVA_APP_REDIRECT_URI=https://activitymap.cc/auth/strava` in Production, which also enables the handoff (Preview and local leave it unset). The Strava application's Authorization Callback Domain must cover `activitymap.cc`; it already does for the web sign-in.
2. Deploy the Convex backend first: it adds the `stravaAppAttempt` sign-in store model. Until then the attempt call fails and every sign-in falls back to the web.
3. Regenerate the App Store provisioning profile if its Associated Domains capability does not already cover `applinks` (it is one capability); `scripts/testflight/` verifies the signed entitlements.
4. **Physical iPhone with the Strava app installed** (a simulator cannot certify any of this). Two questions only a device answers: does the Strava app open the https redirect as a universal link into ActivityMap, and does Strava's callback-domain check accept it? If it opens Safari instead, `/auth/strava` shows the "Return to ActivityMap" page; the fallback is a custom-scheme redirect (`activitymap://activitymap.cc/auth/strava`) in `ACTIVITYMAP_STRAVA_APP_REDIRECT_URI` and `STRAVA_APP_REDIRECT_URI`, which is safe because the verifier stays in the app. Run the matrix in issue #305: installed and signed in, installed but signed out, absent, launch failure, denial, cancellation, warm and cold return, repeat login, wrong-state and replayed return; then check `/me`, a scoped sync, sign-out and revocation.

Use Profile to sign in. `AuthController` stores the ActivityMap session in the Keychain, confirms it through `/api/v1/me`, and supports restoration and revocation.

## Map controls and terrain

The last map control is **Locate me**. It asks for foreground location access only when tapped and requests one fresh fix. It centers at street-level zoom 15, retaining a closer zoom if already set, and preserves bearing, pitch, camera padding, selection and filters. A blue 26-point marker with a white border remains at the last located position until the next successful fix or scope reset. It does not follow the user. Both this marker and the elevation route cursor are overlays following the map’s projected coordinates above map layers and terrain, so their size and visibility remain stable while zooming or tilting. Panning, another camera command, switching away from Map, or backgrounding the app cancels a pending fix. Denied access offers Settings; restricted access, unavailable fixes and a 15-second fix timeout explain how to retry. Fit selection and Fit route remain available in results.

MapLibre’s compass appears when the map is rotated; tapping it returns north to the top. It sits beside the control stack and moves outside the iPad/landscape results panel. A fully expanded phone sheet hides it because no usable map target remains.

**3D map** tilts the MapLibre camera to 50 degrees; it does not enable terrain. `MapTerrain.enabled` remains false as an explicit future integration point. The app uses MapLibre’s native compass, placed clear of the map tools and results. A dedicated rotation gesture requires a 10-degree twist, applies 0.7 sensitivity and snaps within 10 degrees of north. Native automatic globe rotation is disabled so panning and pinch zoom keep the bearing steady.

The native app enables globe projection at runtime for bundled and remote styles. The bundled JSON remains identical to the shared files. Remote styles resolve relative sprite, glyph and source URLs against their original URL before globe projection is added. Photo/place pins and position dots behind the globe are hidden using the SDK's occlusion check.

`MapLibreView` bridges style loaded, camera movement, idle, frame rendering, gestures and taps. `MapLayerSync` restores route layers, raster sources and place labels after every style load and reconciles data changes. Photos, places, clusters and the filter pin are SwiftUI overlays projected on every rendered frame.

`pnpm map-catalog:generate` regenerates the Swift catalog and copies all seven styles into the app bundle. `pnpm map-catalog:check` verifies both outputs. Outdoors and Satellite appear when `MAPTILER_KEY` is configured, matching the web's availability rule.

Issues #391–#393 still require physical-device acceptance: grant and deny the location prompt, retry from Settings, exercise restricted/disabled Location Services and foreground re-entry, confirm compass rotation/reset with touch and VoiceOver, and confirm pitch and style switching on a network-connected device. Simulator tests and captures do not certify those device checks. Heading and follow-location behavior in broader #223 remain separate work.

## Share activity maps

**Share activity** in the bottom detail actions opens a draft for that activity.
The share icon beside Clear in the List footer and beside Fit/Clear in the Map
results header in Combine mode opens a draft for the complete selection, including
filter-hidden members. In Map detail, the header shares only the open activity.
Ordinary map hit results have no group share button. Tapping a result row always
opens its details; the sport icon/checkmark changes selection in Combine mode.
Opening a draft never changes selection, inspection or map framing.

Choose an expiry (1 hour to 30 days; 7 days by default) and whether to show route
ends. The same screen shows the exact activities and disclosed fields; **Create
link** creates the link directly. The first/last 200 m remain hidden by default.
The created URL can be sent or copied with the native share sheet; it stays in memory only.
**Your links** lists existing links and supports immediate revocation. Private
Strava activities are omitted by the existing recipient view.

Web and native clients use authenticated `/api/v1/share-links` (GET/POST) and
`/api/v1/share-links/revoke` (POST), backed by the existing web sharing service.
Deploy these backend routes before shipping the iOS build. No database migration
is needed. Failed or uncertain creation keeps the draft and offers the link list;
account/deployment changes discard late responses and dismiss the sharing flow.

Verification: `ActivitySharingTests`, `ShareLinksAPITests` and
`RenderedActivitySharingTests`, plus the Map row activation regression, pass on
the iPhone 18 Pro / iOS 27 simulator (10 test methods, 22 runs). Captures cover
320–820pt group controls, phone/tablet forms, dark mode and accessibility text.
`node scripts/verify-share-creation.mjs` checks direct web creation and failed
requests at phone and desktop widths using mocked API responses. Real recipient delivery through installed share
extensions and physical-device review remain release checks.

## Local persistence and tests

`LocalStore` owns all SwiftData reads and writes. Records are scoped by deployment URL and authenticated user ID. Activities and photos retain the complete generated DTO as encoded data, with unique scoped keys; UI mappers consume detached values. Each page and its optional sync checkpoint commit in one explicit save, with autosave disabled and rollback on failure. CloudKit is disabled.

The detached activity model preserves unknown metrics and flags as optionals, separately from measured zero and false. Rows show an em dash for unknown distance; detail renders each available measurement independently. Activity dates use the components of `start_date_local` without applying another timezone conversion. Geometry/photo freshness, counts, stream metadata and validated bounds remain available to presentation consumers; no raw stream arrays are loaded into ordinary activity snapshots. Malformed detailed routes fall back to a valid summary, and unreadable geometry never prevents the activity's other fields from loading. These presentation changes require no SwiftData migration or new bootstrap.

`ActivityMapApp` creates the disk store. `SyncController` loads committed snapshots into the UI after sign-in, on foreground entry, every minute while foregrounded, and on manual refresh (list pull-to-refresh, or Settings → Sync now). Unchanged sync results preserve chart calculations, browsing caches and loaded images; checkpoint-only updates do not republish activity data. Stats refreshes its reporting day on foreground entry and each minute, recalculating date windows only when the local day changes. Sync status and errors live in Profile and Settings rather than a persistent bottom bar. The network engine pages activities and photos, then catches up from the first snapshot cursor. Later passes use the last committed change cursor. A `409 sync_rebootstrap_required` triggers one fresh bootstrap.

The account sheet shows sync errors, rate-limit retry time, last successful sync and Strava reconciliation time. Offline launch uses the last verified user identity, bound to the Keychain token and deployment. The app keeps its saved activities until it next syncs: the server revalidates Strava data within seven days, and each sync applies its changes and deletions (see `docs/strava-data-policy.md`). Session expiry, logout, account changes and deauthorization clear scoped data. Transient network/server errors keep the session and usable cache.

`SyncController.summaries` exposes the scoped demand loader for #217. `LocalStore` stores encoded compact summary DTOs separately from activity/photo snapshots, with generation/revision and independent codec/algorithm versions. Normal sync also downloads missing or changed current summaries in background stored-only batches; this includes already-synced libraries and activities without GPS. Activity browsing does not wait for catch-up, and no raw samples are downloaded. See [summary sync](../../docs/summary-sync.md). A visible chart consumer observes `state(for:)` plus `currentSummary(for:)`, calls `load(activityID:)` only while visible and cancels on disappearance. The demand loader reads persisted summaries first and retains its network fallback. Explicit refresh uses the refresh control once; bounded pending polling honors both HTTP and body retry deadlines. Valid last-good encoded data remains available during pending or transient errors. The chart must decode and validate candidate profiles off-main before rendering.

Summary caches reopen offline for a still-valid scoped session regardless of cache/reconciliation age. Committed metadata/source invalidations remove current presentation; deletion/security cleanup removes records and fences late writes. Atomic authoritative replacement retains matching/newer direct results, handles reset generations and deletes orphan summaries only when the replacement commits. Legacy store upgrade, disk reopen, cancellation/deduplication, 202/429/503 timing, stale-source publication and actual replacement/rollback paths have simulator integration coverage. Raw stream persistence remains #216.

A store-open error is displayed without deleting data or falling back silently to memory. Activity editing and deliberate per-activity Refresh from Strava are supported; background refresh tasks remain pending. Refresh shares the editing coordinator’s mutation lock and account/session fence. Complete responses replace the activity and its photo metadata atomically without moving the sync cursor; partial photo refreshes keep the cached photos and show recovery feedback. Server retry deadlines survive reopening the activity details. Refresh remains available independently of edit permission.

Settings shows Strava import coverage and offers **Check Strava for missing
activities**, which asks the server to read the Strava activity list again in
the background. Nothing about the request is stored on the device; the line
under the button comes from the ingestion status. **Sync now** downloads stored
data to this device. See [ingestion status](../../docs/ingestion-status.md).

### Edit an activity in Strava

Open an activity from Map, List or Stats, scroll to its bottom action rows, then tap **Edit activity**. Headers keep the activity name and direct previous/next controls readable. The native form prefills name, description and sport. Save sends only changed fields through the authenticated v1 PATCH endpoint; clearing the description sends an explicit empty string. Cancel offers to discard a changed draft. Submitted saves cannot be dismissed or submitted twice.

Editing requires a verified, connected session and Strava write permission. Offline drafts remain on screen, and rate-limited/server-unavailable saves keep the input and honor Retry-After. An ambiguous connection failure or a result accepted upstream but not reconciled locally asks the user to close and sync before another write; there is no automatic submission or offline queue.

The edit coordinator waits for an existing activity sync, commits the returned DTO through the scoped LocalStore without advancing the change cursor, and reloads the visible cache. Delayed older feed/snapshot rows cannot replace a newer committed activity. Sport/name changes use normal filter and selection reconciliation; source changes invalidate elevation summaries. Deletion, session expiry and account/deployment changes fence late results.

`ActivityEditingTests`, `ActivityEditsAPITests` and `RenderedActivityEditingTests` cover drafts/validation, explicit empty descriptions, request transport, retry timing, disk reopen, older feed/snapshot protection, duplicate submissions, deletion/recreation, account changes, authentication failure and phone/tablet/large-text/error presentation. Real Strava writes and physical-device/VoiceOver acceptance remain an owner review; tests use synthetic responses.

Run the `ActivityMap` scheme's tests in Xcode, or select an installed iOS 26 or newer simulator:

```sh
xcodebuild test -project ios/ActivityMap/ActivityMap.xcodeproj \
  -scheme ActivityMap -destination 'platform=iOS Simulator,name=iPhone 18 Pro' \
  -parallel-testing-enabled NO CODE_SIGNING_ALLOWED=NO
```

Required iOS CI builds the app and runs the selected unit/app-hosted suites plus four real UI smoke methods on an owned simulator when native-related files change. The full UI matrix runs nightly and on request through the full workflow; see the bounded runtime commands below for exact profile boundaries. Broader rendered checks remain separate. Tests use isolated memory stores and a temporary disk store, and the host's `--unit-testing` argument prevents sign-in restoration and automatic Mapbox initialization. The rendered map tests use a local style and synthetic geometry. SwiftUI hosts inject that style through `mapStyleOverride` before creating the map, so subsequent view updates cannot replace it with a remote basemap. No credentials, cached basemap or local server are required.

To exercise real local API pages through the Swift engine into a temporary disk store, start the normal local server, sign in once to get a bearer session for a connected account, and run the opt-in test with that session and the account's activity and photo counts:

```sh
TEST_RUNNER_ACTIVITYMAP_SYNC_TEST_TOKEN=<bearer token> \
TEST_RUNNER_ACTIVITYMAP_SYNC_EXPECTED_ACTIVITIES=<count> \
TEST_RUNNER_ACTIVITYMAP_SYNC_EXPECTED_PHOTOS=<count> \
xcodebuild test -project ios/ActivityMap/ActivityMap.xcodeproj -scheme ActivityMap \
  -destination 'platform=iOS Simulator,id=<simulator-udid>' \
  -parallel-testing-enabled NO -only-testing:ActivityMapTests/LiveSyncTests CODE_SIGNING_ALLOWED=NO
```

It verifies bootstrap, delta catch-up, disk reload and offline UI loading. Normal CI skips this test and uses deterministic HTTP/page fixtures.

## Screenshot gallery

`shared/gallery-scenarios.json` defines the scenario IDs, selected/detail activity IDs and viewport variants consumed by both capture harnesses. Six scenes have matching web captures: Map, selection results, map detail, List, list detail and Filters. Stats (dashboard and expanded Training volume) and Settings remain native-only and show an explicit missing-web placeholder. Set `TEST_RUNNER_ACTIVITYMAP_GALLERY_STATS_TILE` to another tile ID, such as `activityCalendar`, to expand that tile instead.

The `phone-landscape` variant builds each screen in portrait and then rotates the simulator, as a person turning the phone would, so safe areas and size classes are real. Rotating a window before its first layout leaves stale safe-area backgrounds, and the Mapbox map can keep its interim size when its resize completion is lost during rotation; a fitted route then lands off-centre and the capture fails with the projected route and camera centre point.

```sh
scripts/ios-gallery.sh review --web                       # native + running local pnpm dev
scripts/ios-gallery.sh quick --scene list --variant phone # incremental native build
scripts/ios-gallery.sh quick2 --scene list --variant phone --reuse-build --web
scripts/ios-gallery.sh web-check --web-only --scene list,list-detail --variant phone
scripts/ios-gallery.sh review --index-only                # regenerate HTML; no captures/build
scripts/ios-gallery.sh after --baseline review --web      # optional native baseline
node --test scripts/gallery.test.mjs
```

Runs default to timestamped names under `/tmp/activitymap-gallery`; existing runs are never deleted or overwritten by the runner. `run.json` records the commit, dirty state, fixture hash and selected matrix. Capture metadata records the selected IDs and fixture hash; the viewer flags mismatches or unverifiable legacy captures. Choose one viewport in the viewer to compare iOS and web side by side. Images are lazy-loaded from the run folder; keep that folder together. For a single portable HTML export, use `ACTIVITYMAP_GALLERY_EMBED=1 scripts/ios-gallery.sh review --index-only`.

The runner uses stable per-checkout DerivedData for incremental builds. `--reuse-build` runs `test-without-building` only if the Swift/project source fingerprint, simulator name and Xcode version match the last successful build. Scene/variant filters and fixture changes do not require recompilation. `--web-only` and `--index-only` never invoke Xcode. Web capture waits for mounted fixture content, fonts and map/tile readiness instead of fixed multi-second sleeps. Failures stop the run and retain diagnostics.

Both clients load `ActivityMapTests/Gallery/gallery-activities.json`, the curated 20-activity fixture with trimmed route ends. `--full-library` uses a full library export at `~/Library/Caches/ActivityMapGallery/library.json` on both platforms. Missing files or scenario IDs fail validation before building. The runner does not silently fall back to unrelated synthetic activities.

Web fixture injection is enabled only in a development build, using the production routes/components and DTO mapper with an in-memory query cache. It needs no temporary session or database writes, uses signed-out account chrome, and excludes live photos/streams. Start `pnpm dev` from this checkout. Set `ACTIVITYMAP_GALLERY_WEB_URL` for a different local port. Set `NEXT_PUBLIC_MAPBOX_TOKEN` in the runner environment for native remote tiles; web uses the dev server's token. Offline native basemaps and platform-specific map styles are not pixel-equivalent. Both use Europe/Zurich and de-CH presentation; web 150% text is an accessibility stress case, not an exact Dynamic Type equivalent. Captures are visual review evidence, not automated visual approval.

## Stats dashboard

The native shell now exposes Map, List and Stats. Stats retains its scroll position and tile choices while switching destinations, using the fixture-backed engine described in [the calculation handoff](../../docs/native-stats-engine.md). Its ten tiles follow Now → This year → Patterns. Metric/range switches, rolling calendar colours, animated chart expansion, touch inspection and accessible chart values are available. Loading, no history, no matches and cached/error-with-content states use the existing scoped sync presentation.

Stats uses non-date activity filters and tile-owned periods. Reset activity filters preserves the Map/List date range and selection. Normal dashboard entry performs metadata calculations only, without requesting streams, photos or route geometry. Expanded volume grouping, scrollable weekday-row calendar history, current/prior-period comparison bands, and record/calendar/hilliness activity drill-down are included. The compact calendar fits recent week columns to its width and text size, places the active-day count beside its colour switch, and preserves square cells and month cutouts. Expanded history uses lazy columns, retains its visible week and day, and keeps day details below the grid so selection does not shift the timeline. Final device/accessibility certification remains #228.

Wide dashboards keep the same compact Sport mix summary as phones; per-sport measurements require explicit expansion. On iPad, the workspace owns the single fixed header, while expanded tile identity and Back scroll with the detail content. Calendar pans own their horizontal scroll region instead of competing with full-content Back; deliberate edge Back remains available. The calendar keeps intermediate week positions in a scrolling leaf, retaining the initial, settled and departing viewport without rebuilding all history during each pan.

The retired Calendar/Timeline/Progress prototype screens have been removed. See [dashboard review](../../docs/ios-stats-dashboard-review.md) for scope, captures and validation.

For a tile-only web/iOS comparison, start the local web development server and run:

```sh
bash scripts/stats-tile-gallery.sh /tmp/activitymap-stats-review
```

This captures all ten production tiles in their default metric, collapsed and (where supported) expanded: collapsed/expanded PNGs plus expanded-volume month/year captures, with metadata and a self-contained `index.html`. Native tiles are hosted individually; web captures target dashboard elements after clicking their actual expansion controls. Both cards are 378 points/CSS pixels wide at 2× resolution, in light mode and de-CH/Europe-Zurich. Web uses a 450px viewport to accommodate its shell padding; native uses the tile width from its 402pt dashboard. Heights remain natural, so density differences are visible. This is tile review, not full-screen or transition validation.

The existing 20-activity gallery fixture and reporting date `2026-09-22` are shared by both platforms. Override `ACTIVITYMAP_GALLERY_LIBRARY`, `ACTIVITYMAP_STATS_GALLERY_DAY`, `ACTIVITYMAP_GALLERY_WEB_URL`, `ACTIVITYMAP_GALLERY_SIMULATOR` or `ACTIVITYMAP_STATS_GALLERY_BUILD` as needed. The report builder verifies fixture hashes, date, option, dimensions and every expected capture before emitting the comparison. Screenshots and HTML stay in the supplied output directory; no deployment or backend writes occur.

## Map route selection

Tap within 22 points of a visible route to select it. A normal tap replaces selection with all nearby routes; a single hit opens detail, while overlapping hits open a chooser ordered by screen distance, then numeric activity ID descending. The results panel has separate deselection and detail controls. List inspection stays independent.

Any selection has a results panel, including one made in List or Stats; its handle shrinks or grows it. There is no separate hide state or floating selection menu. Clearing selection closes the panel and exits Add mode. Add unions the hit set without changing the active route; choose a result explicitly to activate it. An empty-map tap clears selection in either mode. The panel header discloses how many selections are hidden by filters; clearing and changing Add mode remain available even when all selected routes are hidden. Hidden routes are neither rendered nor picked. Pans/zooms use MapLibre's native gesture recognition and cancel any pending hit query; loading/query errors preserve selection.

Selected routes have a wider white casing; the active route adds a dark outer casing. All layers share one cached GeoJSON snapshot per activity revision, retained across tab changes and cleared on scope reset. Selection/filter updates change layer filters only. Canonical string feature IDs avoid precision loss through Double. Picking queries only the ordinary activity route layer; raster/POI layers cannot enter the hit set. Native annotation controls consume their own taps before route handling; photo-marker integration remains #219.

`RoutePickingTests` covers hit ordering, tolerance, duplicate tile fragments, partial geometry, filtered/hidden selection, stale responses and geometry reuse with 2,000 activities. `RenderedRoutePickingTests` exercises the production layers and query adapter in the real MapLibre renderer. Physical-device gesture/VoiceOver checks and dense-library performance measurements remain acceptance work; the cache build counter is not a frame-time benchmark. `MapResultsTests` and the rendered results scenarios additionally cover the persistent panel, filtering, GPS-less selections, route switching, camera padding and retained presentation.

## Adaptive map results

Map results keep the uncovered map interactive. Phones use a native bottom sheet with **compact**, **medium** and **expanded** stops; wide/landscape layouts use a bottom-trailing panel with compact and expanded states. The grabber controls resizing, while scroll gestures inside results retain the chosen height. Navigation stays reachable, map tools remain at the top right, and Mapbox/provider attribution moves into the uncovered map area.

A single picked activity opens the shared detail directly. Overlapping hits open the collection in hit-test order; existing selected activities added to that collection follow in descending ID order. The panel always covers the complete visible selected set, including GPS-less activities. Previous/next follows the same order and wraps. Browsing results and changing detents do not move the camera. Fit moves the camera without changing the chosen panel height, reserving space for the panel, controls and attribution.

The trailing route symbol in each native result row toggles that activity's active state without opening details, changing selection, fitting the camera or resizing the panel. It stays available in Combine mode, where tapping the row or its sport/selection symbol removes that member. Outside Combine, tapping the row still activates and opens details. Fit frames the active route when present, otherwise the visible selection; it is disabled for an active activity without a GPS route. The active row uses its highlight and blue route symbol instead of an extra status line; metrics wrap when needed on narrow screens and at larger text sizes.

Long-press a Map or List row's title/metrics area for Edit and Share GPX. List also offers Show on map; its redundant Details menu item is omitted because tapping the row already opens details. The menu consumes the long press without opening details or changing selection, including in Combine mode. Edit opens the existing editor; GPX sharing uses the cached route (and sampled elevation when available) and the native share sheet, anchored to the row on iPad.

The phone results sheet sets a conventional `UIBlurEffect` on its native presentation controller before presenting. This preserves the frosted map backdrop without Liquid Glass's sheet-wide press deformation. Changing the background after presentation does not remove that interaction. The rendered backdrop test checks color transmission in light and dark mode; `TEST_RUNNER_ACTIVITYMAP_NATIVE_TOUCH_REVIEW=1` holds its light-mode sheet open for real simulator presses.

The header counts all selected IDs and discloses hidden selections, with Combine, contextual Fit, and Clear selection controls. Per-row deselection does not open another row accidentally. If filters hide every selection, the panel explains that state and offers an explicit filter reset. Restoring filters does not silently reactivate an old detail. Last-item removal, deletion and scope reset close empty results cleanly; ordinary sync and tab switches preserve the presentation. The map renderer remains mounted across tabs.

Rendered simulator scenarios save synthetic review captures under `/tmp/activitymap-results-preview`. They cover single/multiple/hidden/no-GPS selections, compact/expanded states, accessibility text and wide/landscape windows. Camera tests project route coordinates outside both bottom and side panels. These checks do not replace physical-device drag/VoiceOver review.

## Activity details

Map results and independent list inspection share `ActivityDetailContent`; list presentations wrap it in `ActivityDetailPanel`. The panel resolves the current activity by ID, so committed sync updates redraw an open detail and a removed activity cannot leave stale metrics/actions behind. Compact list layouts use a detented sheet; regular-width layouts expand one row into a bounded scrolling panel. Opening/closing list details does not change map selection. Selection, map and detail buttons remain separate controls with at least 44-point targets.

The hierarchy is sport/name/local date, then distance/elapsed time/elevation gain, followed by available time/speed, elevation extrema, heart-rate and power/energy groups. Missing headline values show an em dash (VoiceOver: “Not recorded”); measured zero remains a value. Additional measurements render independently. Long titles/descriptions wrap, metric rows stack when needed, and accessibility text sizes stack the highlights. Edit and Show on map use labelled scrolling rows in the shared `ActivityDetailActions` footer, keeping `ActivityDetailHeading` focused on identity and direct previous/next navigation.

Show on map is functional, with an explicit explanation when there is no GPS route. **Edit activity**, **Show on map** (outside Map), **Share activity**, **View on Strava** and **Export GPX** are visible rows at the bottom of native detail, after the measurements and photos, without an actions heading or explanatory footer. View on Strava tries the canonical HTTPS activity link as a universal link, then uses normal browser fallback; activity IDs retain integer precision and open failures show an alert.

GPX export reads only the existing cache, entirely offline. When a current compact summary has paired GPS and altitude summary values, it exports that sampled track with `<ele>` values in metres and labels the row **Route with elevation**. The summary has up to 300 points, so this export can have less route detail than the activity polyline. The elevations are bucket averages from the chart cache, not raw per-point readings, and are labelled as sampled with averaged elevation in the GPX source. They stay paired with their corresponding sampled GPS points; they are never assigned by index to unrelated polyline vertices or further interpolated. Missing, malformed, stale, unsupported or mismatched elevation data falls back to the best route already chosen by the cache mapper, without elevation. The row uses the short subtitles “Route with elevation”, “Route only”, or “No GPS route”. Files preserve coordinate order and escaped activity name/description; no recording timestamps are invented. Source invalidation immediately removes elevation availability and fences an in-flight export. Export runs off the main actor, uses a bounded safe filename and a unique temporary directory, and presents the native share sheet directly. On iPad the popover is anchored to the GPX row. Cancellation, share completion/errors and detail dismissal remove the temporary file. `ActivityActionTests` covers serialization, cached elevation pairing, fallback geometry, Unicode, short/no-GPS/invalid routes, cancellation, disk errors, cleanup and exact Strava URLs. Rendered action tests exercise offline elevation export/invalidation without network requests, real sharing and repeat cancellation, plus bottom-row ordering, absent actions heading, phone/tablet, large text, dark and simplified/no-GPS rows. Activity-link sharing and map-image export remain separate features (#307/#225).

`ActivityGPXExportController` shares availability, detached sample validation/writing, cancellation, errors and temporary-file ownership between the row context menu and detail action. Render identity uses a compact revision key, so selection redraws do not copy/hash full route coordinates. Row menus prepare lazily and offer sampled-only export on their first opening; direct accessibility activation follows the same validation path. Freshness includes the account scope epoch, activity revision/current snapshot and cached-summary/session revision, including nil-summary exports across logout or deletion/recreation. Superseded success cleans only its own unpublished file; superseded errors stay silent and cannot reset a newer export. Published files retain the existing presenter's independent lease through dismissal. `ActivityGPXWorkflowTests` exercises sampled-only availability, fallback/no-GPS explanations, first activation, independent stale scope/activity/summary success and failure, cancellation with overlapping newer work, failure/retry, and lease ownership. These are deterministic synthetic simulator tests, not a physical-device share-extension or performance certification.

`RenderedActivityDetailTests` hosts the production views in the simulator and checks redraw after same-ID updates/deletion, independent inspection and scrolling across compact, regular-width, landscape, accessibility-text and dark GPS-less fixtures. It writes synthetic review captures to `/tmp/activitymap-detail-preview`; these are visual-review artifacts, not pixel-golden assertions or physical-iPad/VoiceOver certification.

## Map context and navigation

Map/list switches preserve the actual camera (center, zoom, bearing and pitch), basemap and overlays. Both map and list stay mounted across tab switches: this preserves the loaded route renderer without a delayed source reload, as well as the exact list scroll offset. Inactive views ignore touches and are hidden from accessibility; leaving the map cancels pending hit queries while preserving results visibility, detent, Add mode and detail for the return trip. The shared `MapContext` can also restore the camera after renderer recreation. Account/scope resets recreate both views and clear camera and pending navigation, while retaining display preferences.

**Show on map** adds/activates the activity through the shared selection store and frames its latest geometry. Hidden targets require an explicit **Clear filters and show on map** confirmation; GPS-less activities remain inspectable with framing disabled. The camera menu offers **Fit selection**, **Fit filtered routes**, **Reset bearing** and **Reset map view** separately. Switching 2D/3D retains location and zoom.

Fits reserve space for navigation, safe areas, floating controls and the current results sheet. A sheet covering the map’s center defers the request until it shrinks or closes, as the native fit requires a visible projection center. Requests are consumed once after style readiness; later redraws, filter/selection changes and sheet resizing do not repeatedly fit. Point routes use a small extent and zoom cap of 16; date-line routes use the shortest longitude interval. Framing uses native shape fitting plus a projection refinement pass, including globe views and routes crossing the date line.

The native renderer tests cover phone/tablet frame sizes, sheet padding, point/date-line routes, deferred requests, pitch/reset behavior, and a real SwiftUI map/list round trip with camera and exact list-offset restoration, immediate reuse of all 200 rendered routes without a reload, and renderer disposal on scope reset. Physical-device layout and gesture validation remains part of review.

## Shared configuration direction

Portable map sources live in the validated `shared/map-catalog.json` catalogue. The web client reads it directly, while `pnpm map-catalog:generate` produces the committed Swift representation.

The v1 wire types are generated the same way. `pnpm api-dtos:generate` derives `Networking/DTO/ActivityMapAPI.generated.swift` from the Zod contracts in `src/contracts/v1`, and `pnpm api-dtos:check` fails CI if the committed Swift no longer matches them. Do not edit that file by hand; change the Zod schema and regenerate. Its hand-written companion `Networking/DTO/APISupport.swift` holds the pieces generics cannot express — the response envelope, paged lists, `JSONValue`, and the date-tolerant JSON decoder.

Each client composes those sources with platform-native additions. The React-based Friflyt GeoJSON layer therefore stays in the web adapter, and iOS bundles the same seven MapLibre style templates as the web. UI implementation, icons, gestures, and locale-aware date, duration, measurement, and number formatting remain native. API payloads remain defined by OpenAPI.

## Native filters

The Filters inspector exposes individual canonical sports, coordinated sport groups, custom inclusive activity-local days and calendar presets. Group controls derive all/none/mixed from the selected sports; toggling a mixed group selects all its members, while **Only** explicitly isolates a group. There is one sport predicate for map and list.

Distance (km), elapsed duration (h) and elevation gain (m) offer inclusive minimum/maximum comparisons. Decimal drafts use the device decimal separator and apply after validation; input is converted once to canonical metres/seconds. Invalid input retains the labelled applied restriction, and clearing/resetting removes it. Commute, private and flagged each expose Any/Yes/No: Any includes unknown values, while No requires a recorded false.

Date picker assignments capture Gregorian calendar-day keys immediately, so travelling to another device timezone cannot shift an applied range. The pre-existing filter state was in memory only, so there are no persisted instant bounds to migrate. Calendar presets resolve on selection, include the full year/month, and clamp the last-12-months start on leap days. Filters operate only on the cached activity snapshot and never request streams.

`ActivityFilterTests` runs all shared filter projections through the production cache mapper and predicate in UTC, Europe/Zurich and America/Los_Angeles, plus group coordination, filter-induced selection/detail transitions, numeric validation, preset boundaries and offline cached loading. `RenderedFilterTests` captures phone, larger text and tablet presentations plus numeric editor units/reset under `/tmp/activitymap-filter-preview`. Physical-device interaction and VoiceOver certification remain part of #228.

## List sort and display

The list defaults to exact numeric Activity ID descending. Sort controls expose one primary key, matching the parity contract. Unknown/non-finite values stay last in either direction, equal values use numeric ID descending, and normalized text uses Unicode scalar order. Geometry sorts in explicit canonical order `summary`, `detailed`, `refresh_required`. Photo counts use metadata (`total_photo_count`, falling back to `photo_count`) without loading image bytes.

Display options configure individual fields, Compact/Comfortable density and Fit width/Scrollable metrics. Identifying name/sport/local time and independent selection, details and Show on map actions stay visible while horizontally inspecting metrics. Fit width adapts to wider iPad layouts and accessibility text sizes. All available values remain in Details. Preferences persist on the device; account transitions clear selection, inspection and scroll context. Map/list navigation keeps the native lazy List and exact offset alive, including one expanded iPad detail. All filtered results are reachable continuously; selection actions name the complete filtered scope and show none/mixed/all feedback plus hidden selections.

`ActivityListTests` runs shared sort vectors and edge cases through production ordering, verifies device preference persistence, and traverses a 10,000-activity projection. Rendered list tests verify 2,000 reachable lazy rows, exact scroll/inspection retention through the production map/list navigation, and small-phone, large-text, iPad and scrolling-metric layouts. These are simulator checks; physical-device VoiceOver review and measured performance budgets remain in #228/#229.

## Restored browsing preferences

Production browsing persists filters and the settled map camera per account and deployment. Basemap, overlay and Photos/Places visibility are device preferences. Camera padding is recomputed for the current layout. Sign-out/account changes clear visible browsing state; signing in to the same account restores its ordinary filters and camera. Selection, Combine, selected-only scope, inspection, highlighted places and pending map requests are never restored. Account deletion removes that account’s saved filters and camera. Corrupt or unsupported saved values fall back to defaults. Tests and previews use isolated defaults or disable persistence explicitly.

## Scoped activity summaries

List view options → Show summary toggles totals directly (off by default). The summary header offers inline selected / filtered counts while any activities are selected, with a tinted active scope; it wraps only when space or text size requires it. Clearing the selection returns an enabled summary to Filtered. The native list scrolls continuously and has no page/cell scope. Its compact card scrolls with results. A Summary header shows the scope’s activity count and expands grouped details. Distance, elapsed time and elevation gain lead the card in three columns when space allows; the expanded card groups moving time/speed, min/max elevation, and power/heart rate under shared average/weighted/maximum columns. Accessibility text sizes stack these groups. Selected summaries include filter-hidden selections. There are no per-metric contributor counts, day counts or calculation notes. Unknown values are excluded without becoming zero; empty additive totals are zero, while nonempty all-unknown totals remain absent. Weighted average power is averaged as a source metric without weighting activities together.

Aggregates use exact ID membership and activity revision, independently of instantiated cells, list sorting, detail expansion or geometry. The cache recomputes only when source activities or scope membership change and clears on account/deployment reset. Device summary preference uses the existing list settings key; older #211 payloads preserve their sort/display choices and acquire Off as the summary default. Shared summary fixtures, all metric/coverage semantics, local dates across timezones, editing/deletion/filter/selection/cache behavior and 10,000-record traversal are covered by ActivitySummaryTests. Rendered checks cover lazy scrolling, empty and hidden-selected scopes, small-phone/large-text and iPad expanded summaries. Physical-device VoiceOver and measured performance acceptance remain #228/#229.

## Browsing status and recovery

Routine sync status lives in Settings: the last completed device sync, **Sync now**, and a short message while syncing, offline or waiting to retry. Strava import shows **All activities imported**, followed by Details, Photos and Streams coverage, matching web Settings. Account controls appear directly in the form, including sign-out and reconnection only when needed. Empty presentations distinguish preparing/first sync, a completed empty library, no filter matches, no drawable GPS routes, missing offline cache, paused/recoverable sync, expired sign-in and disconnected Strava. Recovery clears filters, switches GPS-less results to the list, retries permitted sync or opens account reconnection. Loading can be paused; retry remains disabled until 429/retryable server wait expires. Large-text map recovery buttons remain outside the explanatory scroll area; list messages are normal scrollable rows so summaries stay reachable.

A valid session may browse a 30-day-old cache with no reconciliation timestamp. Transient failures and status changes retain the library, selection, camera, list context and session. Explicit rejection/expiry, logout/account/deployment transitions and disconnection still clear scoped data. A completed cache survives a failed cursor-recovery snapshot: replacement bootstrap plus catch-up stages in a temporary in-memory store and commits activities, eligible photos and checkpoint atomically only after catch-up succeeds. Initial interrupted bootstrap retains its existing partial-page restart semantics. Recovery never recursively retries a second 409.

`BrowsingStateTests` executes the applicable shared cache-presentation fixtures through `SyncController` and the production presentation, plus old-cache/backoff/cancellation/401/filter-route cases. `SnapshotReplacementTests` covers readable browsing during a gated replacement, successful orphan removal and selection reconciliation, transport/catch-up/repeated-409 failures, incomplete replacements and save rollback preserving the old photos/cursor. The rendered map/list suite captures phone, accessibility text and tablet status/recovery/empty/timestamp views in `/tmp/activitymap-browsing-preview` and verifies renderer retention during transient failure. Physical-device reconnection/touch/VoiceOver review remains #228; summary/profile freshness is handled separately by #215/#217.

## Elevation profiles

Map and List details render cached, aligned elevation/distance summaries through `SyncController.summaries`. Normal sync preloads current stored summaries independently of visible details. Only the relevant expanded detail makes an on-demand request when its local summary is missing; hidden map pages and collapsed panels do not. Leaving/switching detail cancels demand, and decoding runs off the main actor. No raw-stream endpoint is used.

The chart preserves the supplied sampling basis and every sample, including repeated distances. It uses recorded forward distance relative to the first sample, metres below 1 km, kilometres otherwise, and at least 5 m of vertical padding. Time-sampled summaries are drawable only when they also contain aligned, forward recorded distance and altitude; time-only, malformed and stationary summaries are unavailable. Loading and preparation reserve chart space; missing offline profiles, failures and invalidations use a compact inline recovery row. Activities known to have no usable profile omit it. Ready profiles have no offline or dragging captions. Current saved profiles remain viewable offline regardless of age; source invalidation and session cleanup remove them.

On portrait phones, the middle map sheet shows the activity title/date, a compact profile with axes and units, optional description, then one labeled row for recorded distance, moving time and elevation gain. Web and iOS follow [the shared activity detail contract](../../docs/activity-detail-presentation.md). The phone card omits the preliminary summary, chart heading and written range; selected sample values appear only during scrubbing. The remaining measurements appear once in always-open topic groups, with one icon per group and consistent compact substats. Recording metadata follows below; there are no duplicate badges or collapsing stats sections. Scrolling detail content keeps the current sheet height; the grabber still changes detents. The chart and map can remain visible together. Tablet and landscape panels retain the full-size chart. Fit route stays in the persistent Map results header and keeps the normal detail height, with camera padding for the visible panel.

Swift Charts chooses round distance ticks automatically. Native chart selection drives a short distance/altitude readout in a reserved row above the plot, with opaque background and primary text. Web uses the same layout, units, rounding and light/dark accent colors. Drag across the plot to inspect a recorded distance/elevation pair. In Map detail, the corresponding aligned GPS sample moves a contrasting dot without refitting the camera or rebuilding routes. The cursor uses full emissive strength, matching the route layers so Standard night lighting does not dim it. Releasing the drag clears it. Missing GPS never produces an estimated position. VoiceOver exposes the range/distance description, adjustable sample selection and a clear-selection action. The native activity pager yields while a sample is selected.

`ElevationProfileTests` and `ElevationLifecycleTests` cover sample validation, short/flat/repeated-distance routes, GPS alignment, time-only summaries, retry states, old offline caches and invalidation. The rendered detail tests cover phone/tablet/large text, visible demand, detail switching and map cursor/pager integration. A native phone-sheet regression checks that the complete chart and unobscured map cursor are visible together for single and multiple selected activities. Physical-device touch and VoiceOver certification remains part of #228.

## Bounded runtime regression command

Run from the repository root with Xcode 27; no web dependencies are needed for
`node scripts/quality/native-harness.mjs`:

```sh
IOS_TEST_PROFILE=pr pnpm test:ios
IOS_TEST_PROFILE=full pnpm test:ios
```

The local default is `full`. On iOS 27, `pr` builds the real app and runs all 32
selected unit/app-hosted suites plus four real UI smoke methods: List search
filter chip, offline matched places, native GPX sharing/cancellation and List
previous pull. Pull-request CI and pushes
to main select this profile only for native,
shared contract/fixture or native tooling/workflow changes; unavailable diffs run
it conservatively. Web-only changes skip the native app job. It has an
18-minute cold-build limit, 12-minute test limit and 40-minute job limit.
This is not the full UI matrix.

The full profile runs 39 selected suites, including all 57 UI methods, with the
same 18-minute build limit, a 45-minute test limit and a 75-minute manual CI job.
The seven action-matrix configurations run as independent methods so each has
its own result and execution allowance.
Request it through [Full iOS runtime](../../.github/workflows/ios-full.yml) in
Actions, choosing the branch or tag; it also runs nightly on the default branch. Per-test
allowances remain configured at 90 seconds by default and 180 seconds maximum
in both profiles. The wrapper owns a fresh simulator, requires positive passing
results with zero failures/skips for the selected boundary, and saves logs plus
an xcresult bundle. Interrupted full runs do not count as passing coverage.

Before the profile split and Sport mix test-helper correction, the full selection
passed locally on 20 October 2026: 261 logical tests / 376 runtime executions
across 36 suites, including the then-32 UI methods, with zero failures or skips,
on an iPhone 18 Pro / iOS 27.0 simulator using Xcode 27.1. The hosted run failed
the Sport mix scroll-reachability assertion before
exceeding the former 25-minute whole-test budget and is not a full pass. The
helper now accounts for navigation-bar obstruction, and standard/large-text
Sport mix run independently with the same assertions; standard remains in PR
smoke coverage. See
[Quality checks](../../docs/quality-checks.md) for exact smoke methods, suite
boundaries, evidence, timeouts and explicit existing-simulator reuse. Broader
rendered and physical-device acceptance remains separate.

## Photo request and decode pipeline

`PhotoImageCache` coalesces gallery demand and adjacent-page prefetch for the same
photo URL, revision and decoded size (256 or 2048 pixels). `PhotoByteCache` also
shares downloads between sizes. Work belongs to the cache: cancelling a consumer
rejects its result after shared work completes, without cancelling another
consumer's download or decode. If all consumers leave, work completes for reuse;
network resources retain their 45-second timeout. Scope/metadata reconciliation
cancels and fences obsolete work. In-flight entries retire on both success and
failure, so Retry starts a fresh attempt. Invalid-image cleanup includes the
revision fence, including a failed old decode arriving after replacement bytes.

ImageIO thumbnail creation and immediate decompression run in a detached task.
UIImage construction and the 16 MiB decoded-image cache remain on MainActor.
The byte cache retains its 64 MiB disk budget, 12 MiB file limit, protected atomic
writes, backup exclusion, offline reopen and metadata pruning.

`PhotoPipelineTests` gates downloads and decodes to cover shared work, different
sizes, cancellation, network/invalid-image retry, suspended decode invalidation
on logout/account/metadata changes, and old invalid-image cleanup. The existing
`PhotoGalleryTests` exercise adjacent-page demand and rendered viewer behavior.

Representative synthetic evidence, 18 October 2026, Xcode 27.1 Debug,
iPhone 18 Pro / iOS 27.0 simulator: five concurrent 2048-pixel consumers of one
2400×1600 JPEG produced **5 downloads / 5 decodes / 5 main-thread decodes** in a
reconstruction of the old cache-miss path and **1 / 1 / 0** through the shared
pipeline. Aggregate time inside ImageIO was **114.52 ms before / 21.64 ms after**
in that sample. The baseline omits disk bookkeeping, so these are decode-work
measurements rather than total request latency. The mixed-size regression
produces one download and one decode per requested size. Reproduce the synthetic
measurement with `PhotoPipelineTests/syntheticBeforeAfterDemandAndMainThreadEvidence`;
it prints `PHOTO_PIPELINE_SYNTHETIC` and asserts counts, never timing thresholds.
These are synthetic simulator measurements, not physical-device frame-time or
Instruments results. Named-device gallery scrolling, memory pressure and frame
budgets remain #229; no physical-device performance claim is made here.

The focused pipeline/gallery/map-policy suites passed 21 test methods on that
simulator. All three broader `RenderedMapPhotoTests` timed out discovering map
pins or the layers menu before photo demand; the unchanged pre-#414 photo cache
reproduced those same failures. This rendering limitation needs separate review.

## Matched places

Selected, filter-visible routes show server-matched peaks, passes and huts on the
map, including overlapping-route chooser results. **Layers → Activities →
Show places on map** adds cached matches from every displayed activity, following
filters and Only selected. Shared places appear once. The overview uses the same
48-point grouping, 80-marker limit and zoom-12 labels as web. Counted clusters
zoom in; clusters remaining at zoom 18 open a place chooser. An inspected place
stays separate from clusters. The toggle starts off and resets on account change.

Tapping a place on the activity open in Map detail preserves that detail and
selection. Other overview places use the normal route picker: one matching
activity opens detail, several open the activity chooser. Cards contain only
place information and the activity count. A new map pick or Clear selection
dismisses the previous place focus; an empty Combine pick keeps both. The
elevation curve includes separate marks for repeated encounters.
Place icons use a neutral palette and an angular pass glyph. Opening a map card
preserves both its marker anchor and camera position.
Profile icons open their place directly, without a context menu or lift
animation. Named VoiceOver actions reach every encounter without an additional
Places button beside the profile, while retaining sample scrubbing.
In Map detail, choosing an encounter focuses its map card; other
activity details show a compact local card.
Pending, empty results and unavailable coverage show no place status messages or
retry controls. Available results appear normally and stay cached offline.

Backend jobs match stored GPS, and library sync delivers each result as part of
its activity. The app never requests places directly: the loader reads
synchronized bundles from SwiftData, including completed zero-match checks, and
works offline. A route without a current result simply waits for a later sync.
Stream changes, a newly observed catalogue/matcher version, deletion and account
cleanup invalidate the corresponding data. No reference catalogue or matcher is
downloaded.

The overview reads committed SwiftData matches in one scoped batch.
Sync replacements, stream invalidations and matching-version changes refresh the
overview; incomplete/zero replacements remove old visits. Web and iOS share
`shared/parity/map-places.v1.json` for grouping parity.
See [the implementation plan](../../docs/activity-places-ios-plan.md).

`ActivityPlacesTests` covers durable/offline reuse, disk-schema upgrade, account
isolation, source/context/deletion fences, bounded request priority and profile
projection. `ActivityPlacesUITests/testOfflineMapProfileStyleAndSelection` uses
production map/profile components with synthetic offline data and an inline map
style; it covers marker interaction, repeated visits, style changes and selection
preservation, plus active-route/Combine display scope. Unit checks include a
100-result chooser and cancellation when demand shrinks. The journey is
included in the PR and full native profiles.

`MapPlaceTests` covers shared layout policy, 10,000-point grouping, contextual
selection, filters and scope reset. The two overview journeys in
`ActivityPlacesUITests` cover layer controls, cluster zoom, coincident-place
choice, visited/unvisited activity behavior, clearing, filters, rotation and
style replacement using offline synthetic data.
