'use client';

import type { Column, Table } from '@tanstack/react-table';
import { ArrowDownUp, Funnel, X } from 'lucide-react';
import type { ReactNode } from 'react';

import type { Features } from '~/components/list/table-extensions';
import { PlaceSymbol } from '~/components/place-symbol';
import { Button } from '~/components/ui/button';
import { Checkbox } from '~/components/ui/checkbox';
import { Input } from '~/components/ui/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '~/components/ui/popover';
import { useDisplayUnits } from '~/hooks/use-display-preferences';
import type { PlaceKind } from '~/lib/place-filters';
import type { LibraryPlace } from '~/lib/place-library';
import { regionName, regionOptions } from '~/lib/regions';
import { measurementScale, measurementUnit } from '~/lib/units';
import { cn } from '~/lib/utils';

type PlaceColumn = Column<Features, LibraryPlace>;
type PlaceTable = Table<Features, LibraryPlace>;

const kinds: { value: PlaceKind; label: string }[] = [
  { value: 'peak', label: 'Peaks' },
  { value: 'pass', label: 'Passes' },
  { value: 'hut', label: 'Huts' },
];

/** Ticking kinds shows only those; none ticked shows all. */
function KindField({ column }: { column: PlaceColumn }) {
  const chosen = (column.getFilterValue() as PlaceKind[] | undefined) ?? [];
  return (
    <fieldset>
      <legend className="mb-1 text-xs text-muted-foreground">Show only</legend>
      {kinds.map(({ value, label }) => (
        <label
          key={value}
          className="flex min-h-9 cursor-pointer items-center gap-2 text-sm"
        >
          <Checkbox
            checked={chosen.includes(value)}
            onCheckedChange={(checked) => {
              const next = kinds
                .map((kind) => kind.value)
                .filter((kind) =>
                  kind === value ? checked === true : chosen.includes(kind),
                );
              column.setFilterValue(next.length ? next : undefined);
            }}
          />
          <PlaceSymbol kind={value} className="size-4" />
          {label}
        </label>
      ))}
    </fieldset>
  );
}

/** The countries, or regions, of all listed places. Regions follow a country
 * filter. Ticking some shows only those, a border place under either side. */
function RegionField({
  column,
  table,
}: {
  column: PlaceColumn;
  table: PlaceTable;
}) {
  const chosen = (column.getFilterValue() as string[] | undefined) ?? [];
  const countries = regionOptions(
    table.getCoreRowModel().rows.map((row) => row.original.regions),
  );
  const within = table.getColumn('country')?.getFilterValue() as
    string[] | undefined;
  const options =
    column.id === 'country'
      ? countries
      : countries
          .filter(({ code }) => !within?.length || within.includes(code))
          .flatMap(({ regions }) => regions);
  // A ticked one stays, so that it can be unticked.
  const gone = chosen
    .filter((code) => options.every((option) => option.code !== code))
    .map((code) => ({ code, name: regionName(code), count: 0 }));
  if (!options.length && !gone.length) return null;
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-xs text-muted-foreground">
        {column.id === 'country' ? 'Countries' : 'Regions'}
      </legend>
      <div className="max-h-56 overflow-y-auto">
        {[...options, ...gone].map(({ code, name, count }) => (
          <label
            key={code}
            className="flex min-h-9 cursor-pointer items-center gap-2 text-sm"
          >
            <Checkbox
              checked={chosen.includes(code)}
              onCheckedChange={(checked) => {
                const next = chosen.filter((other) => other !== code);
                if (checked === true) next.push(code);
                column.setFilterValue(next.length ? next : undefined);
              }}
            />
            <span className="min-w-0 flex-1 truncate" title={name}>
              {name}
            </span>
            <span className="pr-1 text-xs text-muted-foreground tabular-nums">
              {count}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function MinimumField({
  column,
  label,
  unit,
  scale = 1,
}: {
  column: PlaceColumn;
  label: string;
  unit?: string;
  scale?: number;
}) {
  const value = column.getFilterValue() as number | undefined;
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="flex-1">{label}</span>
      <Input
        className="h-9 w-20 text-right"
        inputMode="numeric"
        placeholder="0"
        value={value === undefined ? '' : String(Math.round(value / scale))}
        onChange={(event) => {
          const typed = event.target.value.trim();
          if (!/^\d{0,5}$/.test(typed)) return;
          const least = Number(typed) * scale;
          column.setFilterValue(least > 0 ? least : undefined);
        }}
      />
      {unit && <span className="w-4 text-muted-foreground">{unit}</span>}
    </label>
  );
}

function ElevationField({ column }: { column: PlaceColumn }) {
  const units = useDisplayUnits();
  return (
    <MinimumField
      column={column}
      label="Elevation at least"
      unit={measurementUnit('elevation', units)}
      scale={measurementScale('elevation', units)}
    />
  );
}

function VisitsField({ column }: { column: PlaceColumn }) {
  return <MinimumField column={column} label="Visits at least" />;
}

function FilterPopover({
  label,
  active,
  className,
  children,
}: {
  label: string;
  active: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={active ? `${label} (on)` : label}
          title={label}
          className={cn(
            'shrink-0 text-muted-foreground',
            active && 'text-header-background hover:text-header-background',
            className,
          )}
        >
          <Funnel
            className={cn('size-3.5', active && 'fill-current')}
            aria-hidden
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label={label}
        className="w-60 space-y-2 p-3"
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

/** The Kind column's header is only this button, to stay as narrow as its
 * symbols, so sorting is inside. On phones, where the other headers have no
 * room for a filter, it holds them all. */
export function KindFilter({
  column,
  table,
}: {
  column: PlaceColumn;
  table: PlaceTable;
}) {
  const elevation = table.getColumn('elevation');
  const visits = table.getColumn('visits');
  const country = table.getColumn('country');
  const region = table.getColumn('region');
  const sort = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="w-full"
      onClick={() => column.toggleSorting()}
    >
      <ArrowDownUp className="size-3.5" aria-hidden />
      Sort by kind
    </Button>
  );
  return (
    <>
      <FilterPopover
        label="Filter by kind"
        active={column.getIsFiltered()}
        className="-mx-1.5 hidden h-8 w-7 sm:inline-flex"
      >
        <KindField column={column} />
        {sort}
      </FilterPopover>
      <FilterPopover
        label="Filter places"
        active={table.store.state.columnFilters.length > 0}
        className="-mx-1.5 h-8 w-7 sm:hidden"
      >
        <KindField column={column} />
        {elevation && <ElevationField column={elevation} />}
        {visits && <VisitsField column={visits} />}
        {country && <RegionField column={country} table={table} />}
        {region && <RegionField column={region} table={table} />}
        {sort}
      </FilterPopover>
    </>
  );
}

const headerFilter = 'hidden h-8 w-6 sm:inline-flex';
export function ElevationFilter({ column }: { column: PlaceColumn }) {
  return (
    <FilterPopover
      label="Filter by elevation"
      active={column.getIsFiltered()}
      className={headerFilter}
    >
      <ElevationField column={column} />
    </FilterPopover>
  );
}
type RegionFilterProps = { column: PlaceColumn; table: PlaceTable };
export function CountryFilter({ column, table }: RegionFilterProps) {
  return (
    <FilterPopover
      label="Filter by country"
      active={column.getIsFiltered()}
      className={headerFilter}
    >
      <RegionField column={column} table={table} />
    </FilterPopover>
  );
}
export function RegionFilter({ column, table }: RegionFilterProps) {
  return (
    <FilterPopover
      label="Filter by region"
      active={column.getIsFiltered()}
      className={headerFilter}
    >
      <RegionField column={column} table={table} />
    </FilterPopover>
  );
}
export function VisitsFilter({ column }: { column: PlaceColumn }) {
  return (
    <FilterPopover
      label="Filter by visits"
      active={column.getIsFiltered()}
      className={headerFilter}
    >
      <VisitsField column={column} />
    </FilterPopover>
  );
}

export function ClearPlaceFilters({ table }: { table: PlaceTable }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-6"
      aria-label="Clear table filters"
      title="Clear table filters"
      onClick={() => table.setColumnFilters([])}
    >
      <X className="size-3.5" aria-hidden />
    </Button>
  );
}
