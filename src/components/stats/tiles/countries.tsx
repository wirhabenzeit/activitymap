'use client';

// The Countries tile: how many countries the activities visited, or regions
// while they are all in one country, and in focus every one of them.
import { formatPreferredDate } from '~/lib/date-preferences';
import { message } from '~/lib/presentation/messages';
import { countryFlag, countryName, regionName } from '~/lib/regions';
import {
  type VisitedArea,
  firstVisitCount,
  leadingAreas,
  regionCount,
  visitedCountries,
} from '~/lib/stats/countries';
import { recapNoun } from '~/lib/stats/recap-text';
import { dateOfDay, yearStart } from '~/lib/stats/tile-series';

import { type TileContext, type TileView } from './tiles';

const faceRows = 5;

function visitedIn(
  { activities, today }: TileContext,
  option: string | undefined,
) {
  const first = yearStart(dateOfDay(today).getUTCFullYear());
  return visitedCountries(
    activities,
    option === 'currentYear' ? first : -Infinity,
    today,
  );
}

const Flag = ({ code }: { code: string }) => (
  <span aria-hidden="true">{countryFlag(code)}</span>
);

/** A country or region, which filters to itself where that is possible. */
function AreaName({
  code,
  flag,
  onShow,
}: {
  code: string;
  flag: boolean;
  onShow: TileContext['onShowRegion'];
}) {
  const name = regionName(code);
  const content = (
    <>
      {flag && (
        <>
          <Flag code={code} />{' '}
        </>
      )}
      <span className={onShow && 'group-hover:underline'}>{name}</span>
    </>
  );
  if (!onShow) return content;
  const label = message('stats.countries.show', { area: name });
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="group -mx-1 max-w-full cursor-pointer truncate rounded-sm px-1 py-1 text-left focus-visible:outline-2 focus-visible:outline-ring"
      onClick={() => onShow(code)}
    >
      {content}
    </button>
  );
}

function AreaRow({
  area,
  dateFormat,
  onShow,
  country = false,
}: {
  area: VisitedArea;
  dateFormat: TileContext['dateFormat'];
  onShow: TileContext['onShowRegion'];
  country?: boolean;
}) {
  const date = (day: number) =>
    formatPreferredDate(dateOfDay(day), dateFormat ?? 'system');
  return (
    <tr className={country ? 'border-t font-medium' : 'text-muted-foreground'}>
      <th
        scope="row"
        className={`py-1 pr-3 text-left ${country ? 'font-medium' : 'pl-6 font-normal'}`}
      >
        <AreaName code={area.code} flag={country} onShow={onShow} />
      </th>
      <td className="pr-3 text-right">{area.count}</td>
      <td className="hidden pr-3 text-right whitespace-nowrap @min-[480px]:table-cell">
        {date(area.first)}
      </td>
      <td className="text-right whitespace-nowrap">{date(area.last)}</td>
    </tr>
  );
}

export const countriesView: TileView = {
  expandable: true,
  // The adjacent range switch already names This year / All time.
  compactPeriod: () => message('stats.countries.activities'),
  period: ({ today }, option) =>
    option === 'currentYear'
      ? String(dateOfDay(today).getUTCFullYear())
      : 'All time',
  summary: (context, option) => {
    const visited = visitedIn(context, option);
    const { level, areas } = leadingAreas(visited);
    if (areas.length === 0)
      return {
        value: '—',
        unit: '',
        sub: visited.waiting
          ? message('stats.countries.waiting', { count: visited.waiting })
          : message('stats.countries.none'),
      };
    const parts: string[] = [];
    if (level === 'region')
      parts.push(
        message('stats.countries.within', {
          country: countryName(areas[0]!.code),
        }),
      );
    // Always this year's, also beside the total of all years.
    const added = firstVisitCount(visitedIn(context, 'currentYear'), areas);
    if (added)
      parts.push(
        message('stats.countries.new', {
          count: added,
          year: String(dateOfDay(context.today).getUTCFullYear()),
        }),
      );
    const regions = regionCount(visited);
    if (level === 'country' && regions)
      parts.push(message('stats.countries.regions', { count: regions }));
    return {
      value: String(areas.length),
      unit: recapNoun(level, areas.length),
      sub: parts.join(' · '),
    };
  },
  face: (context, option, expanded) => {
    const visited = visitedIn(context, option);
    if (!expanded) {
      const { areas } = leadingAreas(visited);
      // A single hidden row takes the space of the line that would replace it.
      const shown = areas.slice(
        0,
        areas.length === faceRows + 1 ? faceRows + 1 : faceRows,
      );
      return (
        <div className="pt-3 text-xs">
          <ul>
            {shown.map(({ code, count }) => (
              <li key={code} className="flex items-baseline gap-2">
                <span className="min-w-0 truncate" title={regionName(code)}>
                  <AreaName code={code} flag onShow={context.onShowRegion} />
                </span>
                <span className="ml-auto text-muted-foreground tabular-nums">
                  {count}
                </span>
              </li>
            ))}
          </ul>
          {areas.length > shown.length && (
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              {message('stats.countries.more', {
                count: areas.length - shown.length,
              })}
            </p>
          )}
        </div>
      );
    }
    return (
      <div className="mt-4 text-sm">
        {visited.countries.length > 0 && (
          <table
            aria-label={message('stats.tile.countries')}
            className="w-full tabular-nums"
          >
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="pb-2 text-left font-medium">
                  {message('stats.tile.countries')}
                </th>
                <th className="pr-3 pb-2 text-right font-medium">
                  {message('stats.countries.activities')}
                </th>
                <th className="hidden pr-3 pb-2 text-right font-medium @min-[480px]:table-cell">
                  {message('stats.countries.first')}
                </th>
                <th className="pb-2 text-right font-medium">
                  {message('stats.countries.last')}
                </th>
              </tr>
            </thead>
            {visited.countries.map(({ regions, ...country }) => (
              <tbody key={country.code}>
                <AreaRow
                  area={country}
                  dateFormat={context.dateFormat}
                  onShow={context.onShowRegion}
                  country
                />
                {regions.map((region) => (
                  <AreaRow
                    key={region.code}
                    area={region}
                    dateFormat={context.dateFormat}
                    onShow={context.onShowRegion}
                  />
                ))}
              </tbody>
            ))}
          </table>
        )}
        <p className="mt-4 text-xs text-muted-foreground">
          {message('stats.countries.counted')}
          {visited.waiting > 0 &&
            visited.countries.length > 0 &&
            ` ${message('stats.countries.waiting', { count: visited.waiting })}`}
        </p>
      </div>
    );
  },
};
