#!/usr/bin/env bash
# Phase 4 matched journeys: web phone/tablet, then one iPhone and one iPad.
# Each platform run keeps the same curated library and shared scenario state.
# Optional: ACTIVITYMAP_GALLERY_ROOT, PHASE4_IPHONE, PHASE4_IPAD, PHASE4_SCENES.
set -euo pipefail
repo="$(cd "$(dirname "$0")/.." && pwd)"
root="${ACTIVITYMAP_GALLERY_ROOT:-/tmp/activitymap-gallery}"
run="${1:-phase4-$(date +%Y%m%d-%H%M%S)}"
phone="${PHASE4_IPHONE:-ActivityMap Local}"
tablet="${PHASE4_IPAD:-iPad Pro 11-inch (M5)}"
scenes="${PHASE4_SCENES:-map-results,map-second,list,list-step,list-detail,list-no-route,photos-detail,photo-viewer,offline-status,offline-detail,filters,stats,stats-expanded,stats-populated,stats-drilldown,stats-return,settings,settings-display,share}"

cd "$repo"
bash scripts/ios-gallery.sh "$run-web" --web-only --scene "$scenes" --variant phone,tablet
bash scripts/ios-gallery.sh "$run-phone" --simulator "$phone" --scene "$scenes" --variant phone
bash scripts/ios-gallery.sh "$run-tablet" --simulator "$tablet" --scene "$scenes" --variant tablet
node scripts/combine-gallery.mjs "$root/$run" "$root/$run-web" "$root/$run-phone" "$root/$run-tablet"
