// Every sentence of the yearly recap that depends on its numbers.
// shared/stats-recap-fixtures.v1.json pins the results for both clients.
import { type PlaceKind } from '~/lib/place-symbols';
import { message } from '~/lib/presentation/messages';
import { statsRecap } from '~/settings/stats-recap.generated';
import { type StatsMetric } from '~/settings/stats-tiles.generated';

import { comparisonPresentation } from './presentation-policy';
import { type RecapPlaces, type StandoutKind, type YearRecap } from './recap';

type Facts = Pick<YearRecap, 'year' | 'complete' | 'totals' | 'previous'>;

export function recapChange(recap: Facts, metric: StatsMetric): string | null {
  if (!recap.previous) return null;
  const { magnitude, direction } = comparisonPresentation(
    recap.totals[metric],
    recap.previous[metric],
  );
  if (magnitude === null) return null;
  const year = String(recap.year - 1);
  if (magnitude === 0)
    return recap.complete
      ? message('stats.recap.change.same', { year })
      : message('stats.recap.change.sameSoFar', { year });
  const values = { percent: magnitude, year };
  if (direction === 'higher')
    return recap.complete
      ? message('stats.recap.change.more', values)
      : message('stats.recap.change.moreSoFar', values);
  return recap.complete
    ? message('stats.recap.change.less', values)
    : message('stats.recap.change.lessSoFar', values);
}

export function recapFact({ totals }: Pick<Facts, 'totals'>): string | null {
  const everest = totals.elevation / statsRecap.facts.everestM;
  if (everest >= 1)
    return message('stats.recap.fact.everest', { times: everest.toFixed(1) });
  const earth = (totals.distance / statsRecap.facts.earthKm) * 100;
  if (earth >= 1)
    return message('stats.recap.fact.earth', { percent: Math.round(earth) });
  return null;
}

/** "a", "a and b", "a, b and c". */
function list(parts: string[]): string {
  const last = parts.at(-1)!;
  if (parts.length === 1) return last;
  const first = parts
    .slice(0, -1)
    .reduce((first, next) => message('stats.recap.list.next', { first, next }));
  return message('stats.recap.list.last', { first, last });
}

export const recapStandoutTitle = (kinds: StandoutKind[]) =>
  list(
    kinds.map((kind, index) => {
      const label = message(`stats.recap.standouts.${kind}`);
      return index ? label.toLowerCase() : label;
    }),
  );

const kindOrder: PlaceKind[] = ['peak', 'pass', 'hut'];

/** The headline kind, and one line about everything else. */
export function recapPlacesText({ places, firstVisits }: RecapPlaces): {
  kind: PlaceKind;
  count: number;
  detail: string;
} {
  const [lead, ...others] = kindOrder.flatMap((kind) => {
    const count = places.filter((place) => place.kind === kind).length;
    return count ? [{ kind, count }] : [];
  });
  const detail: string[] = [];
  if (others.length)
    detail.push(
      message('stats.recap.places.others', {
        places: list(
          others.map(({ kind, count }) =>
            message(`stats.recap.places.${kind}`, { count }),
          ),
        ),
      }),
    );
  if (firstVisits)
    detail.push(message('stats.recap.places.first', { count: firstVisits }));
  return { ...lead!, detail: detail.join(' ') };
}

/** A noun after a number that counts up by itself. */
export const recapNoun = (
  kind: PlaceKind | 'activity' | 'country' | 'region',
  count: number,
) =>
  count === 1
    ? message(`stats.recap.noun.${kind}`)
    : message(`stats.recap.noun.${kind}Plural`);

export const recapShare = (share: number) =>
  share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`;
