import names from '../../shared/region-names.json';

/**
 * Countries and regions as activities and places name them: an ISO 3166-2
 * code (`CH-GR`), or an ISO 3166-1 code (`LI`) where only the country is
 * known. See docs/activity-regions.md.
 */
const regionNames: Readonly<Record<string, string>> = names;
let countryNames: Intl.DisplayNames | undefined;

/** The country of a code: itself, or the part before the region. */
export const countryOf = (code: string) => code.slice(0, 2);

export function countryFlag(code: string) {
  const country = countryOf(code);
  if (!/^[A-Z]{2}$/.test(country)) return '';
  return String.fromCodePoint(
    ...Array.from(country, (letter) => 0x1f1e6 + letter.charCodeAt(0) - 65),
  );
}

export function countryName(code: string) {
  // The interface is in English, whatever the formatting locale is.
  countryNames ??= new Intl.DisplayNames('en', { type: 'region' });
  return countryNames.of(countryOf(code)) ?? countryOf(code);
}

/** The region's name, or the country's for a country code. */
export const regionName = (code: string) =>
  code.length === 2 ? countryName(code) : (regionNames[code] ?? code);

/** Whether any of `codes` is `filter`, or lies in it when it is a country. */
export const inRegion = (
  codes: readonly string[] | undefined,
  filter: string,
) =>
  codes?.some(
    (code) =>
      code === filter || (filter.length === 2 && countryOf(code) === filter),
  ) ?? false;

/** The distinct countries of `codes`, in their order. */
export const countriesOf = (codes: readonly string[] = []) => [
  ...new Set(codes.map(countryOf)),
];

/** One line for people: "Graubünden, Switzerland", and with several
 * countries "Valais, Switzerland · Piemonte, Italy". */
export function describeRegions(codes: readonly string[] = []) {
  return countriesOf(codes)
    .map((country) =>
      [
        ...codes
          .filter((code) => code.length > 2 && countryOf(code) === country)
          .map(regionName),
        countryName(country),
      ].join(', '),
    )
    .join(' · ');
}

export type RegionOption = { code: string; name: string; count: number };
export type CountryOption = RegionOption & { regions: RegionOption[] };

/** The countries among `items`, by name, each with its regions and how many
 * items lie in it. An item in two regions of a country counts once for it. */
export function regionOptions(
  items: Iterable<readonly string[] | undefined>,
): CountryOption[] {
  const counts = new Map<string, number>();
  for (const codes of items)
    for (const code of new Set([...(codes ?? []), ...countriesOf(codes)]))
      counts.set(code, (counts.get(code) ?? 0) + 1);
  const collator = new Intl.Collator('en');
  const options = [...counts]
    .map(([code, count]) => ({ code, count, name: regionName(code) }))
    .sort((a, b) => collator.compare(a.name, b.name));
  return options
    .filter(({ code }) => code.length === 2)
    .map((country) => ({
      ...country,
      regions: options.filter(
        ({ code }) => code.length > 2 && countryOf(code) === country.code,
      ),
    }));
}
