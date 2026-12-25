import { activityURL, inspectedActivity } from '~/components/list/inspection';
import { inspectedPlace, placeURL } from '~/components/places/url';
import { recapURL, recapYearOf } from '~/components/stats/recap/url';
import { focusedTile, tileFocusURL } from '~/components/stats/tiles/focus';
import type { StatsTileID } from '~/settings/stats-tiles.generated';

type Surface = 'list' | 'stats' | 'places';
type HistoryMetadata = {
  activityListDetail?: { returnTo: string };
  statsActivityDetail?: { returnTo: string };
  placesActivityDetail?: { returnTo: string };
  /** `depth` counts the entries back to the list: a place, then an activity. */
  placeDetail?: { returnTo: string; depth: number };
  statsTileFocus?: { dashboardURL: string };
  statsRecap?: { returnTo: string };
};
type Listener = (reason: 'pop' | 'change') => void;
const listeners = new Set<Listener>();
const notify = (reason: 'pop' | 'change') => {
  for (const listener of listeners) listener(reason);
};
const pop = () => notify('pop');

/** One native listener, regardless of how many browsing surfaces subscribe. */
export function subscribeBrowsingHistory(listener: Listener) {
  if (!listeners.size) window.addEventListener('popstate', pop);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener('popstate', pop);
  };
}
export const browsingHistorySnapshot = () => window.location.href;
export const browsingHistoryServerSnapshot = () => '';

function metadata(): HistoryMetadata {
  const state: unknown = window.history.state;
  if (!state || typeof state !== 'object') return {};
  const result: HistoryMetadata = {};
  if ('activityListDetail' in state && validReturn(state.activityListDetail))
    result.activityListDetail = state.activityListDetail;
  if ('statsActivityDetail' in state && validReturn(state.statsActivityDetail))
    result.statsActivityDetail = state.statsActivityDetail;
  if (
    'placesActivityDetail' in state &&
    validReturn(state.placesActivityDetail)
  )
    result.placesActivityDetail = state.placesActivityDetail;
  if (
    'placeDetail' in state &&
    validReturn(state.placeDetail) &&
    'depth' in state.placeDetail &&
    (state.placeDetail.depth === 1 || state.placeDetail.depth === 2)
  )
    result.placeDetail = {
      returnTo: state.placeDetail.returnTo,
      depth: state.placeDetail.depth,
    };
  if ('statsRecap' in state && validReturn(state.statsRecap))
    result.statsRecap = state.statsRecap;
  if (
    'statsTileFocus' in state &&
    state.statsTileFocus &&
    typeof state.statsTileFocus === 'object' &&
    'dashboardURL' in state.statsTileFocus &&
    typeof state.statsTileFocus.dashboardURL === 'string'
  )
    result.statsTileFocus = { dashboardURL: state.statsTileFocus.dashboardURL };
  return result;
}
function validReturn(value: unknown): value is { returnTo: string } {
  return (
    !!value &&
    typeof value === 'object' &&
    'returnTo' in value &&
    typeof value.returnTo === 'string'
  );
}
function write(
  mode: 'push' | 'replace',
  href: string,
  state: HistoryMetadata = {},
) {
  // Never forward Next's __NA flag: its supported native integration copies
  // internals itself, while forwarding that flag bypasses URL notification.
  if (mode === 'push') window.history.pushState(state, '', href);
  else window.history.replaceState(state, '', href);
  notify('change');
}
const inspectionKeys = {
  list: 'activityListDetail',
  stats: 'statsActivityDetail',
  places: 'placesActivityDetail',
} as const satisfies Record<Surface, keyof HistoryMetadata>;
const inspectionKey = (surface: Surface) => inspectionKeys[surface];
export function openActivityInspection(surface: Surface, id: number) {
  const current = inspectedActivity(window.location.search);
  if (current === id) return;
  const state = metadata();
  if (!current) {
    state[inspectionKey(surface)] = {
      returnTo: activityURL(window.location.href, 0),
    };
    if (state.placeDetail) state.placeDetail.depth = 2;
  }
  // Stepping replaces one inspection session; direct links gain no invented parent.
  write(
    current ? 'replace' : 'push',
    activityURL(window.location.href, id),
    state,
  );
}
export function closeActivityInspection(surface: Surface) {
  const state = metadata();
  if (state[inspectionKey(surface)]?.returnTo) window.history.back();
  else {
    state[inspectionKey(surface)] = undefined;
    write('replace', activityURL(window.location.href, 0), state);
  }
}
/** Opening a place pushes one entry; another place replaces it, also from
 * under an activity opened in the first. */
export function openPlace(id: string) {
  const search = window.location.search;
  const current = inspectedPlace(search);
  if (current === id && !inspectedActivity(search)) return;
  const state = metadata();
  if (!current)
    state.placeDetail = {
      returnTo: placeURL(window.location.href, null),
      depth: 1,
    };
  delete state.placesActivityDetail;
  write(
    current ? 'replace' : 'push',
    placeURL(window.location.href, id),
    state,
  );
}
export function closePlace() {
  const state = metadata();
  if (state.placeDetail) window.history.go(-state.placeDetail.depth);
  else write('replace', placeURL(window.location.href, null));
}
export function openTileFocus(id: StatsTileID) {
  write('push', tileFocusURL(window.location.href, id), {
    statsTileFocus: { dashboardURL: tileFocusURL(window.location.href, null) },
  });
}
export function focusCloseTarget() {
  const state = metadata();
  if (
    inspectedActivity(window.location.search) &&
    !state.statsActivityDetail?.returnTo
  )
    return 'inspection';
  if (state.statsActivityDetail?.returnTo || state.statsTileFocus?.dashboardURL)
    return 'back';
  return 'dashboard';
}
export function closeTileFocus() {
  switch (focusCloseTarget()) {
    case 'inspection':
      closeActivityInspection('stats');
      break;
    case 'back':
      window.history.back();
      break;
    case 'dashboard':
      write('replace', tileFocusURL(window.location.href, null));
      break;
  }
}
export const currentFocusedTile = () => focusedTile(window.location.search);

export const currentRecapYear = () => recapYearOf(window.location.search);
/** Opening pushes one entry; picking another year replaces it. */
export function openRecap(year: number) {
  const current = currentRecapYear();
  if (current === year) return;
  const state = metadata();
  if (current === null)
    state.statsRecap = { returnTo: recapURL(window.location.href, null) };
  write(
    current === null ? 'push' : 'replace',
    recapURL(window.location.href, year),
    state,
  );
}
export function closeRecap() {
  const state = metadata();
  if (state.statsRecap) window.history.back();
  else write('replace', recapURL(window.location.href, null), state);
}
