'use client';

import { type RowData, type Table } from '@tanstack/react-table';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from 'lucide-react';
import type { ReactNode } from 'react';

import {
  ClearSelectionButton,
  CombineSelectionButton,
  SelectionCount,
} from '~/components/activity-selection-controls';
import { Button } from '~/components/ui/button';
import { cn } from '~/lib/utils';

import { DataTableViewOptions } from './data-table-view-options';
import { type Features } from './table-extensions';

interface DataTablePaginationProps<TData extends RowData> {
  table: Table<Features, TData>;
  className?: string;
  /** Visible columns that fit-to-width mode is currently leaving out. */
  hiddenByFit?: Set<string>;
  selectionActions?: ReactNode;
  /** Ordinary filter-eligible IDs, the same projection the Map selection bar
   * uses. Header-search narrowing is deliberately excluded. */
  selectionVisibleIDs?: readonly number[];
  /** Shown in place of the selection controls, for rows without a selection. */
  status?: ReactNode;
  rowNoun?: string;
}

export function DataTablePagination<TData extends RowData>({
  table,
  className,
  hiddenByFit,
  selectionActions,
  selectionVisibleIDs,
  status,
  rowNoun,
}: DataTablePaginationProps<TData>) {
  const filtered = table.getFilteredRowModel().rows.length;

  return (
    <div
      {...(status == null && {
        'data-selection-bar': true,
        'data-selection-footer': true,
      })}
      className={cn(
        '@container/list-pagination flex flex-wrap items-center gap-y-1 border-t border-border bg-muted px-2 py-1',
        className,
      )}
    >
      <div className="flex min-w-0 grow basis-32 items-center gap-1">
        {status ?? (
          <>
            <CombineSelectionButton />
            <SelectionCount
              filterIDs={selectionVisibleIDs}
              filteredCount={filtered}
            />
          </>
        )}
      </div>
      {status == null && (
        <div className="flex shrink-0 items-center empty:hidden">
          {selectionActions}
          <ClearSelectionButton />
        </div>
      )}
      <div className="ms-auto flex shrink-0 items-center gap-2">
        <DataTableViewOptions
          table={table}
          hiddenByFit={hiddenByFit}
          selectable={status == null}
          rowNoun={rowNoun}
        />
        {table.getPageCount() > 1 && (
          <div className="flex shrink-0 items-center gap-4">
            <div className="flex items-center gap-1 @xl/list-pagination:gap-2">
              <Button
                variant="outline"
                className="hidden size-11 p-0 @xl/list-pagination:inline-flex"
                onClick={() => table.setPageIndex(0)}
                disabled={!table.getCanPreviousPage()}
              >
                <span className="sr-only">Go to first page</span>
                <ChevronsLeft className="h-4 w-4" />
              </Button>
              <Button
                variant="outline"
                className="size-11 p-0"
                onClick={() => table.previousPage()}
                disabled={!table.getCanPreviousPage()}
              >
                <span className="sr-only">Go to previous page</span>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="px-1 text-sm font-medium whitespace-nowrap">
                {`${table.store.state.pagination.pageIndex + 1}/${table.getPageCount()}`}
              </span>
              <Button
                variant="outline"
                className="size-11 p-0"
                onClick={() => table.nextPage()}
                disabled={!table.getCanNextPage()}
              >
                <span className="sr-only">Go to next page</span>
                <ChevronRight className="h-4 w-4" />
              </Button>
              <Button
                variant="outline"
                className="hidden size-11 p-0 @xl/list-pagination:inline-flex"
                onClick={() => table.setPageIndex(table.getPageCount() - 1)}
                disabled={!table.getCanNextPage()}
              >
                <span className="sr-only">Go to last page</span>
                <ChevronsRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
