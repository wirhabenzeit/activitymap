'use client';

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DoubleArrowLeftIcon,
  DoubleArrowRightIcon,
} from '@radix-ui/react-icons';
import { type RowData, type Table } from '@tanstack/react-table';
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
}

export function DataTablePagination<TData extends RowData>({
  table,
  className,
  hiddenByFit,
  selectionActions,
  selectionVisibleIDs,
}: DataTablePaginationProps<TData>) {
  const filtered = table.getFilteredRowModel().rows.length;

  return (
    <div
      data-selection-bar
      data-selection-footer
      className={cn(
        '@container/list-pagination flex flex-wrap items-center gap-y-1 border-t border-border bg-muted px-2 py-1',
        className,
      )}
    >
      <div className="flex min-w-0 grow basis-32 items-center gap-1">
        <CombineSelectionButton />
        <SelectionCount
          filterIDs={selectionVisibleIDs}
          filteredCount={filtered}
        />
      </div>
      <div className="flex shrink-0 items-center empty:hidden">
        {selectionActions}
        <ClearSelectionButton />
      </div>
      <div className="ms-auto flex shrink-0 items-center gap-2">
        <DataTableViewOptions table={table} hiddenByFit={hiddenByFit} />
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
                <DoubleArrowLeftIcon className="h-4 w-4" />
              </Button>
              <Button
                variant="outline"
                className="size-11 p-0"
                onClick={() => table.previousPage()}
                disabled={!table.getCanPreviousPage()}
              >
                <span className="sr-only">Go to previous page</span>
                <ChevronLeftIcon className="h-4 w-4" />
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
                <ChevronRightIcon className="h-4 w-4" />
              </Button>
              <Button
                variant="outline"
                className="hidden size-11 p-0 @xl/list-pagination:inline-flex"
                onClick={() => table.setPageIndex(table.getPageCount() - 1)}
                disabled={!table.getCanNextPage()}
              >
                <span className="sr-only">Go to last page</span>
                <DoubleArrowRightIcon className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
