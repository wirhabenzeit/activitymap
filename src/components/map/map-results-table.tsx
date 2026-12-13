'use client';

import { type RefObject, useMemo, useState } from 'react';

import {
  ActivityRowMenu,
  type ActivityRowMenuRequest,
} from '~/components/list/activity-row-menu';
import { ActivityCard, ActivityCardContent } from '~/components/list/card';
import { columns } from '~/components/list/columns';
import { DataTable } from '~/components/list/data-table';
import { panelColumnVisibility } from '~/components/map/panel-column-menu';
import type { Activity } from '~/lib/activity';
import { useShallowStore } from '~/store';

/**
 * The Map panel's result rows and their inspector. Rows are the visible
 * selected activities; the row menu acts on one of them without changing the
 * selection, the active route or the open detail.
 */
export function MapResultsTable({
  rows,
  filterIDSet,
  detailId,
  onOpenDetail,
  onDetailBack,
  detailBackButtonRef,
  className,
}: {
  rows: Activity[];
  filterIDSet: ReadonlySet<number>;
  detailId: number;
  onOpenDetail: (id: number) => void;
  onDetailBack: () => void;
  detailBackButtonRef?: RefObject<HTMLButtonElement | null>;
  className?: string;
}) {
  const { selected, setSelected, highlighted, compactList } = useShallowStore(
    (state) => ({
      selected: state.selected,
      setSelected: state.setSelected,
      highlighted: state.highlighted,
      compactList: state.compactList,
    }),
  );
  const [rowMenu, setRowMenu] = useState<ActivityRowMenuRequest | null>(null);
  const columnFilters = useMemo(
    () => [{ id: 'id', value: filterIDSet }],
    [filterIDSet],
  );
  const mapColumns = useMemo(
    () =>
      columns.map((column) => {
        // Size columns to the panel instead of the list page's fixed minimums,
        // so the table never scrolls sideways on narrow screens.
        const meta = column.meta && {
          ...column.meta,
          width: column.id === 'name' ? 'minmax(0, 1fr)' : 'max-content',
          // Keep the name and its highlight control readable before
          // spending the remaining panel width on metric columns.
          ...(column.id === 'name' && { minWidth: 240 }),
        };
        return column.id === 'name'
          ? {
              ...column,
              meta,
              cell: ({
                row,
              }: {
                row: Parameters<typeof ActivityCard>[0]['row'];
              }) => (
                <ActivityCard
                  row={row}
                  showMapButton={false}
                  showHighlightButton
                />
              ),
            }
          : { ...column, meta };
      }),
    [],
  );
  const mapColumnVisibility = useMemo(
    () => panelColumnVisibility(compactList.columnVisibility),
    [compactList.columnVisibility],
  );
  return (
    <>
      <DataTable
        className={className}
        scrollHint={detailId === 0}
        columns={mapColumns}
        data={rows}
        selected={selected}
        setSelected={setSelected}
        columnFilters={columnFilters}
        paginationControl={false}
        cellClassName="max-lg:px-2 max-lg:border-r-0"
        activeId={detailId}
        highlightedId={highlighted}
        onRowClick={(row) => onOpenDetail(row.original.id)}
        onRowContextMenu={(row, at) =>
          setRowMenu({ ...at, activity: row.original })
        }
        onDetailBack={onDetailBack}
        detailBackButtonRef={detailBackButtonRef}
        renderDetails={(row) => (
          <ActivityCardContent
            key={row.id}
            activity={row.original}
            stickyHeader
            showMapButton={false}
          />
        )}
        {...compactList}
        columnVisibility={mapColumnVisibility}
      />
      {/* Map routes are already on the map, so rows omit Show on map. */}
      <ActivityRowMenu request={rowMenu} onClose={() => setRowMenu(null)} />
    </>
  );
}
