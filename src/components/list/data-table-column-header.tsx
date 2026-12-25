'use client';

import { type Column, type RowData } from '@tanstack/react-table';
import { ChevronDown, ChevronUp, ChevronsUpDown } from 'lucide-react';

import { Button } from '~/components/ui/button';
import { cn } from '~/lib/utils';

import { type Features } from './table-extensions';

interface DataTableColumnHeaderProps<
  TData extends RowData,
  TValue,
> extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  column: Column<Features, TData, TValue>;
  title?: string;
  /** The column's filter button, beside sorting. */
  filter?: React.ReactNode;
}

export function DataTableColumnHeader<TData extends RowData, TValue>({
  column,
  className,
  children,
  title,
  filter,
}: DataTableColumnHeaderProps<TData, TValue>) {
  if (!column.getCanSort()) {
    return (
      <div className={cn(className)}>
        {title}
        {children}
      </div>
    );
  }

  return (
    <div className={cn('flex w-full items-center space-x-2', className)}>
      <div className="flex-1">
        {title && <span className="h-4 w-4">{title}</span>}
        {children}
      </div>
      {/* Grouped, so that a filter hidden on phones leaves no gap. */}
      <div className="flex items-center">
        <Button
          variant="ghost"
          size="sm"
          className="h-8 w-4 px-0 data-[state=open]:bg-accent"
          aria-label={`Sort by ${title ?? column.columnDef.meta?.title ?? column.id}`}
          onClick={() => column.toggleSorting()}
        >
          {column.getIsSorted() === 'desc' ? (
            <ChevronDown className="h-4 w-4" />
          ) : column.getIsSorted() === 'asc' ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronsUpDown className="h-4 w-4" />
          )}
        </Button>
        {filter}
      </div>
    </div>
  );
}
