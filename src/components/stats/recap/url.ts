import { inspectedActivity } from '~/components/list/inspection';

/** An activity opened from the recap shows in its place until it is closed. */
export function recapYearOf(search: string): number | null {
  if (inspectedActivity(search)) return null;
  const value = new URLSearchParams(search).get('recap');
  return value && /^\d{4}$/.test(value) ? Number(value) : null;
}

export function recapURL(href: string, year: number | null): string {
  const url = new URL(href);
  if (year === null) url.searchParams.delete('recap');
  else url.searchParams.set('recap', String(year));
  return `${url.pathname}${url.search}${url.hash}`;
}
