import type { Column, ColumnDef, Row, Table } from '@tanstack/react-table';
import { CalendarPlus, Repeat } from 'lucide-react';
import type { ComponentType } from 'react';

import { WidthModeToggle, summaryRows } from '~/components/list/columns';
import { DataTableColumnHeader } from '~/components/list/data-table-column-header';
import type { Features } from '~/components/list/table-extensions';
import { Button } from '~/components/ui/button';
import {
  useDateFormat,
  useDisplayUnits,
  useFormattingLocale,
} from '~/hooks/use-display-preferences';
import { placeKindLabel } from '~/lib/activity-places';
import { aggregateMetric } from '~/lib/activity-presentation';
import { formatPreferredDate } from '~/lib/date-preferences';
import {
  type PlaceFilterID,
  type PlaceFilterValues,
  placeFilters,
} from '~/lib/place-filters';
import { placeCountries, placeRegionNames } from '~/lib/place-history';
import type { LibraryPlace } from '~/lib/place-library';
import { numberFormatter } from '~/lib/presentation/formatters';
import { semanticAction, semanticMetric } from '~/lib/presentation/icons';
import { message } from '~/lib/presentation/messages';
import { formatMeasurement } from '~/lib/units';

import {
  CountryFilter,
  ElevationFilter,
  KindFilter,
  RegionFilter,
  VisitsFilter,
} from './column-filters';
import { PlaceBadge } from './place-badge';

type PlaceColumn = ColumnDef<Features, LibraryPlace>;
type PlaceTable = Table<Features, LibraryPlace>;

function Elevation({ value }: { value: number | null }) {
  const units = useDisplayUnits();
  const locale = useFormattingLocale();
  return formatMeasurement(value, 'elevation', units, locale);
}

function VisitDate({ value }: { value: string }) {
  const dateFormat = useDateFormat();
  const locale = useFormattingLocale();
  return formatPreferredDate(value, dateFormat, locale);
}

function Count({ value }: { value: number }) {
  return numberFormatter(useFormattingLocale()).format(value);
}

const filterBy =
  <ID extends PlaceFilterID>(id: ID) =>
  (
    row: Row<Features, LibraryPlace>,
    _columnId: string,
    value: PlaceFilterValues[ID],
  ) =>
    placeFilters[id](row.original, value);

/** A right-aligned column under an icon, like the activity metrics. */
function metric(
  id: string,
  title: string,
  Icon: ComponentType<{ className?: string }>,
  column: Pick<PlaceColumn, 'cell' | 'footer' | 'filterFn'> & {
    accessorFn: (place: LibraryPlace) => unknown;
    fitMinWidth?: string;
    Filter?: ComponentType<{ column: Column<Features, LibraryPlace> }>;
  },
): PlaceColumn {
  const { fitMinWidth, Filter, ...definition } = column;
  return {
    id,
    sortDescFirst: true,
    meta: { title, width: 'minmax(70px, 1fr)', fitMinWidth },
    header: ({ column }) => (
      <DataTableColumnHeader
        column={column}
        filter={Filter && <Filter column={column} />}
      >
        <div className="flex w-full justify-end" title={title}>
          <Icon className="h-4 w-4" aria-hidden="true" />
          <span className="sr-only">{title}</span>
        </div>
      </DataTableColumnHeader>
    ),
    ...definition,
  };
}

/** Names, every one of them for a place on a border. */
const names = (
  id: 'country' | 'region',
  title: string,
  accessorFn: (place: LibraryPlace) => string,
  Filter: typeof CountryFilter,
): PlaceColumn => ({
  id,
  accessorFn,
  filterFn: filterBy(id),
  meta: { title, width: 'minmax(110px, 1.5fr)', fitMinWidth: '8em' },
  header: ({ column, table }) => (
    <DataTableColumnHeader
      column={column}
      title={title}
      filter={<Filter column={column} table={table} />}
    />
  ),
  cell: ({ getValue }) => (
    <div className="truncate" title={getValue() as string}>
      {getValue() as string}
    </div>
  ),
});

const highest = (table: PlaceTable) =>
  aggregateMetric(
    summaryRows(table).map((row) => row.original.elevationM),
    'max',
  ).value;
const visits = (table: PlaceTable) =>
  summaryRows(table).reduce((sum, row) => sum + row.original.activityCount, 0);

export function placeColumns(
  onShow: (place: LibraryPlace, destination: 'map') => void,
): PlaceColumn[] {
  const showOnMap = semanticAction('showOnMap');
  return [
    {
      id: 'name',
      accessorKey: 'name',
      enableHiding: false,
      meta: {
        title: message('activity.edit.name'),
        width: 'minmax(200px, 3fr)',
        fitMinWidth: '7.5em',
      },
      header: ({ column, table }) => (
        <DataTableColumnHeader column={column}>
          <div className="flex items-center space-x-2">
            <span>{message('activity.edit.name')}</span>
            {/* Phones have it in the View menu. */}
            <div className="hidden flex-1 text-right sm:block">
              <WidthModeToggle table={table} />
            </div>
          </div>
        </DataTableColumnHeader>
      ),
      cell: ({ row }) => (
        <div className="flex w-full min-w-0 items-center space-x-2">
          <div
            className="truncate text-primary hover:underline"
            title={row.original.name}
          >
            {row.original.name}
          </div>
          <div className="flex-1" />
          <Button
            type="button"
            variant="ghost"
            className="hidden h-6 w-8 shrink-0 p-0 text-muted-foreground sm:inline-flex"
            onClick={() => onShow(row.original, 'map')}
            aria-label={message('activity.action.named', {
              action: showOnMap.label,
              name: row.original.name,
            })}
            title={showOnMap.label}
          >
            <showOnMap.Icon className="size-4" aria-hidden="true" />
          </Button>
        </div>
      ),
      footer: ({ table }) => (
        <div className="text-xs">
          {table.store.state.summaryRow === 'page'
            ? message('list.thisPage')
            : 'Filtered places'}{' '}
          · {summaryRows(table).length}
        </div>
      ),
    },
    {
      id: 'kind',
      accessorFn: placeKindLabel,
      filterFn: filterBy('kind'),
      meta: { title: 'Kind', width: 'minmax(36px, 0fr)' },
      header: ({ column, table }) => (
        <KindFilter column={column} table={table} />
      ),
      cell: ({ row }) => (
        <span title={placeKindLabel(row.original)}>
          <PlaceBadge place={row.original} plain />
        </span>
      ),
    },
    metric('elevation', 'Elevation', semanticMetric('elev_high').Icon, {
      accessorFn: (place) => place.elevationM,
      filterFn: filterBy('elevation'),
      Filter: ElevationFilter,
      cell: ({ row }) => (
        <div className="w-full text-right">
          <Elevation value={row.original.elevationM} />
        </div>
      ),
      footer: ({ table }) => (
        <div className="w-full text-right">
          ≤<Elevation value={highest(table)} />
        </div>
      ),
    }),
    metric('visits', 'Visits', Repeat, {
      accessorFn: (place) => place.activityCount,
      filterFn: filterBy('visits'),
      Filter: VisitsFilter,
      cell: ({ row }) => (
        <div className="w-full text-right">
          <Count value={row.original.activityCount} />
        </div>
      ),
      footer: ({ table }) => (
        <div className="w-full text-right">
          <Count value={visits(table)} />
        </div>
      ),
    }),
    metric('latest', 'Last visit', semanticMetric('date').Icon, {
      accessorFn: (place) => place.latestVisit,
      fitMinWidth: '7em',
      cell: ({ row }) => (
        <div className="w-full text-right">
          <VisitDate value={row.original.latestVisit} />
        </div>
      ),
    }),
    names('region', 'Region', placeRegionNames, RegionFilter),
    names('country', 'Country', placeCountries, CountryFilter),
    metric('first', 'First visit', CalendarPlus, {
      accessorFn: (place) => place.firstVisit,
      fitMinWidth: '7em',
      cell: ({ row }) => (
        <div className="w-full text-right">
          <VisitDate value={row.original.firstVisit} />
        </div>
      ),
    }),
  ];
}
