import type { MapLayerMouseEvent, Map as MapLibreMap } from 'maplibre-gl';

/** Long enough for the second tap of a double tap, short enough to feel direct. */
const SECOND_TAP_MS = 300;
/** Browsers report a click right after the touch that caused it. */
const TOUCH_CLICK_MS = 1000;
/** A timer this late means the page was too busy to report touches. */
const BUSY_MS = 100;

/**
 * Listens for clicks and single taps. A touch may be the first half of a
 * double tap, or of tap, hold and slide, which both zoom the map. So a tap
 * waits briefly and is dropped when another touch follows. Mouse clicks are
 * reported at once. Returns a function that stops listening.
 */
export function onSingleTap(
  map: Pick<MapLibreMap, 'on' | 'off'>,
  handler: (event: MapLayerMouseEvent) => void,
  layer?: string,
): () => void {
  let lastTouch = -Infinity;
  let pending: ReturnType<typeof setTimeout> | undefined;
  const touchstart = () => {
    lastTouch = Date.now();
    clearTimeout(pending);
  };
  const wait = (event: MapLayerMouseEvent, delay: number) => {
    const due = Date.now() + delay;
    pending = setTimeout(() => {
      // A late timer means the page was busy, so a second touch may be queued.
      if (Date.now() - due > BUSY_MS) wait(event, BUSY_MS);
      else handler(event);
    }, delay);
  };
  const click = (event: MapLayerMouseEvent) => {
    clearTimeout(pending);
    if (Date.now() - lastTouch > TOUCH_CLICK_MS) handler(event);
    else wait(event, SECOND_TAP_MS);
  };
  map.on('touchstart', touchstart);
  if (layer) map.on('click', layer, click);
  else map.on('click', click);
  return () => {
    clearTimeout(pending);
    map.off('touchstart', touchstart);
    if (layer) map.off('click', layer, click);
    else map.off('click', click);
  };
}
