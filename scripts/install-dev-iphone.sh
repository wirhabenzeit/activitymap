#!/usr/bin/env bash
# Build this checkout as "ActivityMap Dev" and install it on a connected iPhone.
# It lives beside the TestFlight app: own bundle ID, icon and sign-in scheme.
#
#   scripts/install-dev-iphone.sh                  # first paired iPhone
#   scripts/install-dev-iphone.sh --device NAME|UDID
#   scripts/install-dev-iphone.sh --no-launch
#   scripts/install-dev-iphone.sh --build-only     # build and verify, no install
#   scripts/install-dev-iphone.sh --release        # optimized Dev app for performance review
#
# The optional MapTiler key comes from MAPTILER_KEY, else from IOS_MAPTILER_KEY in
# .env.development.local (this checkout, then the main one), else from
# Config/Local.xcconfig in this checkout or the main checkout. The web's
# NEXT_PUBLIC_MAPTILER_KEY is restricted to browser origins and fails in the app.
set -euo pipefail
repo="$(cd "$(dirname "$0")/.." && pwd)"
device="" launch=1 install=1 configuration=Debug
while [[ $# -gt 0 ]]; do
  case "$1" in
    --device) device="$2"; shift 2 ;;
    --no-launch) launch=""; shift ;;
    --build-only) install=""; shift ;;
    --release) configuration=Release; shift ;;
    -h|--help) sed -n '2,12p' "$0"; exit ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

bundle_id=page.dominik.activitymap.dev
tmp="${TMPDIR:-/tmp}"
work="${tmp%/}/activitymap-dev-iphone-$(printf '%s' "$repo" | shasum | cut -c1-12)"
mkdir -p "$work"

# Physical, paired iPhones only: never a simulator.
xcrun devicectl list devices --json-output "$work/devices.json" >/dev/null
udid="$(python3 - "$work/devices.json" "$device" <<'EOF'
import json, sys
devices = json.load(open(sys.argv[1]))['result']['devices']
wanted = sys.argv[2]
def fields(device):
    properties = device.get('properties', {})
    return (properties.get('hardware', device.get('hardwareProperties', {})),
            properties.get('connection', device.get('connectionProperties', {})),
            properties.get('state', device.get('deviceProperties', {})))

phones = []
for device in devices:
    hardware, connection, state = fields(device)
    # New devicectl omits the default physical reality; ECID identifies hardware.
    physical = hardware.get('reality') == 'physical' or (
        hardware.get('reality') is None and hardware.get('ecid') is not None)
    if (physical and hardware.get('deviceType') == 'iPhone'
            and connection.get('pairingState') == 'paired'):
        phones.append(device)
if wanted:
    phones = [d for d in phones if wanted in (fields(d)[0].get('udid'), fields(d)[2].get('name'))]
if not phones:
    sys.exit('No paired iPhone found' + (f' matching {wanted!r}' if wanted else '') + '. Connect and unlock it, then trust this Mac.')
phone = phones[0]
hardware, _, state = fields(phone)
print(hardware['udid'])
print(f"Device: {state['name']}", file=sys.stderr)
EOF
)"

local_config() { [[ -f "$1/ios/ActivityMap/Config/Local.xcconfig" ]] && echo "$1/ios/ActivityMap/Config/Local.xcconfig"; }
# KEY=value from a dotenv file, without surrounding quotes; empty when absent.
env_value() {
  [[ -f "$1/.env.development.local" ]] || return 0
  sed -n "s/^[[:space:]]*$2[[:space:]]*=[[:space:]]*//p" "$1/.env.development.local" | tail -1 \
    | sed -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\\(.*\\)'$/\\1/"
}
main_checkout="$(git -C "$repo" worktree list --porcelain | sed -n '1s/^worktree //p')"
token="${MAPTILER_KEY:-}"
[[ -n "$token" ]] || token="$(env_value "$repo" IOS_MAPTILER_KEY)"
[[ -n "$token" ]] || token="$(env_value "$main_checkout" IOS_MAPTILER_KEY)"
settings=()
if [[ -z "$token" && -z "$(local_config "$repo")" ]]; then
  # A worktree has no ignored Local.xcconfig: take only the token from the main one.
  config="$(local_config "$main_checkout" || true)"
  [[ -n "$config" ]] && token="$(sed -n 's/^[[:space:]]*MAPTILER_KEY[[:space:]]*=[[:space:]]*//p' "$config" | tail -1)"
fi
[[ -n "$token" ]] && settings+=("MAPTILER_KEY=$token")

branch="$(git -C "$repo" branch --show-current)"
echo "Building $(git -C "$repo" rev-parse --short HEAD) (${branch:-detached HEAD}, $configuration); log: $work/build.log" >&2
xcodebuild build -project "$repo/ios/ActivityMap/ActivityMap.xcodeproj" -scheme ActivityMap \
  -configuration "$configuration" -destination "platform=iOS,id=$udid" -derivedDataPath "$work/DerivedData" \
  -allowProvisioningUpdates \
  ACTIVITYMAP_BUNDLE_ID_SUFFIX=.dev ACTIVITYMAP_DISPLAY_NAME="ActivityMap Dev" \
  ACTIVITYMAP_APP_ICON=AppIconDev ACTIVITYMAP_AUTH_CALLBACK_SCHEME=activitymap-dev \
  ACTIVITYMAP_AUTH_REDIRECT_URI=activitymap-dev://auth/callback \
  ACTIVITYMAP_STRAVA_APP_SIGN_IN=NO \
  ${settings[@]+"${settings[@]}"} >"$work/build.log" 2>&1 || {
    grep -E "error:" "$work/build.log" | head -10 >&2
    echo "Build failed; see $work/build.log" >&2
    exit 1
  }

app="$work/DerivedData/Build/Products/$configuration-iphoneos/ActivityMap.app"
plist() { /usr/libexec/PlistBuddy -c "Print :$1" "$app/Info.plist" 2>/dev/null || true; }
# Never overwrite the TestFlight app (page.dominik.activitymap) by accident.
[[ "$(plist CFBundleIdentifier)" == "$bundle_id" ]] || { echo "Built bundle ID is $(plist CFBundleIdentifier), not $bundle_id; not installing." >&2; exit 1; }
echo "Server: $(plist ActivityMapAPIBaseURL)" >&2
[[ -n "$install" ]] || { echo "Built $app" >&2; exit; }

xcrun devicectl device install app --device "$udid" "$app" >"$work/install.log" 2>&1 || {
  tail -5 "$work/install.log" >&2; exit 1
}
echo "Installed ActivityMap Dev ($bundle_id)." >&2
if [[ -n "$launch" ]]; then
  xcrun devicectl device process launch --device "$udid" "$bundle_id" >"$work/launch.log" 2>&1 \
    && echo "Launched." >&2 \
    || echo "Not launched (is the iPhone locked?). Open ActivityMap Dev on the phone." >&2
fi
