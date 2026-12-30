#!/usr/bin/env bash
# Pull-request checks for the iOS app, without a simulator or an app build:
#   tests    the unit tests that need no UIKit or MapLibre, natively on macOS
#   compile  the whole app and both test targets for the iOS simulator, through
#            the compiler's type, initialisation and data-race checks
#   codecs   the stream DTO and compact codec proofs
# Linking, resources, MapLibre rendering and UI journeys are covered by
# ios-full.yml. Name checks to run only those: ios-fast.sh tests
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root/ios"
logs="${QUALITY_OUTPUT:-$root/output/quality/ios-fast}"
work="$(mktemp -d "${TMPDIR:-/tmp}/activitymap-ios-fast.XXXXXX")"
trap 'rm -rf "$work"' EXIT
mkdir -p "$logs"

tests() {
  # Serial, like the app-hosted run: some tests share process-wide state.
  swift test --only-use-versions-from-resolved-file --disable-index-store --no-parallel
}

compile() {
  local sdk platform products="$work/products" convex maplibre plugins
  sdk="$(xcrun --sdk iphonesimulator --show-sdk-path)"
  platform="$(xcrun --sdk iphonesimulator --show-sdk-platform-path)/Developer"
  plugins="$(dirname "$(xcrun -f swiftc)")/../lib/swift/host/plugins/testing"
  convex=.build/checkouts/convex-swift
  maplibre="$(echo .build/artifacts/*/MapLibre/MapLibre.xcframework/ios-arm64*-simulator)"
  mkdir -p "$products"
  local ios=(-wmo -sdk "$sdk" -target arm64-apple-ios26.0-simulator
    -module-cache-path "$work/modules" -suppress-warnings
    -I "$products" -I "$convex/libconvexmobile-rs.xcframework/ios-arm64-simulator/Headers"
    -F "$maplibre" -F "$platform/Library/Frameworks" -I "$platform/usr/lib")
  # The settings of the app and unit-test targets in ActivityMap.xcodeproj.
  local app=(-swift-version 6 -DDEBUG -default-isolation MainActor
    -enable-upcoming-feature InferIsolatedConformances
    -enable-upcoming-feature NonisolatedNonsendingByDefault)
  local tests=("${app[@]}") module
  for module in UniFFI ConvexMobile; do
    swiftc "${ios[@]}" -parse-as-library -module-name "$module" -emit-module \
      -emit-module-path "$products/$module.swiftmodule" "$convex/Sources/$module"/*.swift
  done
  app+=(-enable-upcoming-feature MemberImportVisibility -enable-testing
    -parse-as-library -module-name ActivityMap)
  # The app's interface alone, so its tests need not wait for its bodies.
  find ActivityMap/ActivityMap -name '*.swift' -print0 | xargs -0 swiftc "${ios[@]}" "${app[@]}" \
    -Xfrontend -experimental-skip-all-function-bodies \
    -emit-module -emit-module-path "$products/ActivityMap.swiftmodule"
  # Emitting SIL to nowhere runs every diagnostic pass but generates no code.
  find ActivityMap/ActivityMap -name '*.swift' -print0 | xargs -0 swiftc "${ios[@]}" "${app[@]}" \
    -emit-sil -o /dev/null &
  local app_check=$!
  local status=0
  find ActivityMap/ActivityMapTests -name '*.swift' -print0 | xargs -0 swiftc "${ios[@]}" "${tests[@]}" \
    -plugin-path "$plugins" -module-name ActivityMapTests -emit-sil -o /dev/null || status=1
  find ActivityMap/ActivityMapUITests -name '*.swift' -print0 | xargs -0 swiftc "${ios[@]}" \
    -swift-version 6 -module-name ActivityMapUITests -emit-sil -o /dev/null || status=1
  wait "$app_check" || status=1
  return $status
}

codecs() {
  bash "$root/scripts/verify-stream-dtos.sh" "${STREAM_DTO_BASE:-origin/main}"
  bash "$root/scripts/verify-compact-stream-codec.sh"
}

checks=("$@")
[ ${#checks[@]} -gt 0 ] || checks=(tests compile codecs)
# The app and this package must build against the same dependencies.
python3 - Package.resolved ActivityMap/ActivityMap.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved <<'PY'
import json, sys
package, app = (json.load(open(path))["pins"] for path in sys.argv[1:])
if package != app:
    sys.exit("ios/Package.resolved and the Xcode project pin different dependencies; update ios/Package.swift and run `swift package resolve` in ios/")
PY
SECONDS=0
swift package --only-use-versions-from-resolved-file resolve
echo "Packages resolved in ${SECONDS}s."

pids=()
for check in "${checks[@]}"; do
  case "$check" in tests | compile | codecs) ;; *) echo "Unknown check: $check" >&2; exit 2 ;; esac
  (
    set -euo pipefail
    SECONDS=0
    status=0
    # A plain `if` would switch off `set -e` inside the function.
    set +e
    (set -e; "$check") > "$logs/$check.log" 2>&1
    status=$?
    set -e
    echo "$check: $([ $status = 0 ] && echo passed || echo FAILED) in ${SECONDS}s"
    exit $status
  ) &
  pids+=($!)
done

failed=0
for index in "${!checks[@]}"; do
  if ! wait "${pids[$index]}"; then
    failed=1
    echo "::group::${checks[$index]} log"
    # Failures first; the rest of the log is the uploaded artifact.
    grep -aE 'error:|recorded an issue|Fatal|Precondition' "$logs/${checks[$index]}.log" | head -50 || true
    tail -40 "$logs/${checks[$index]}.log"
    echo "::endgroup::"
  fi
done
if [[ " ${checks[*]} " == *" tests "* ]]; then grep -a 'Test run with' "$logs/tests.log" || failed=1; fi
echo "iOS fast checks finished in ${SECONDS}s."
exit $failed
