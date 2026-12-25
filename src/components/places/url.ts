const PLACE_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function inspectedPlace(search: string): string | null {
  const value = new URLSearchParams(search).get('place');
  return value && PLACE_ID.test(value) ? value : null;
}

/** Changing or closing the place also leaves an activity opened from it. */
export function placeURL(url: string, id: string | null) {
  const next = new URL(url);
  if (id) next.searchParams.set('place', id);
  else next.searchParams.delete('place');
  next.searchParams.delete('activity');
  return `${next.pathname}${next.search}${next.hash}`;
}
