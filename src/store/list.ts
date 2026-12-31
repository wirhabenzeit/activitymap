import {
  type ColumnPinningState,
  type ColumnVisibilityState,
  type SortingState,
  type Updater,
} from '@tanstack/react-table';
import { type WritableDraft } from 'immer';
import { type Dispatch, type SetStateAction } from 'react';
import { type StateCreator } from 'zustand';

import { type RootState } from './index';

export type SummaryRowState = null | 'page' | 'all' | 'selected';
export type DensityState = 'sm' | 'md' | 'lg';

export type ListState = {
  sorting: SortingState;
  density: DensityState;
  summaryRow: SummaryRowState;
  columnVisibility: ColumnVisibilityState;
  columnPinning: ColumnPinningState;
  /** Hide columns that don't fit instead of scrolling sideways. */
  fitWidth: boolean;
};

export type ListActions = {
  setDensity: Dispatch<SetStateAction<DensityState>>;
  setSorting: Dispatch<SetStateAction<SortingState>>;
  setSummaryRow: Dispatch<SetStateAction<SummaryRowState>>;
  setColumnVisibility: Dispatch<Updater<ColumnVisibilityState>>;
  setColumnPinning: Dispatch<Updater<ColumnPinningState>>;
  setFitWidth: Dispatch<Updater<boolean>>;
};

export type ListSlice = {
  compactList: ListState & ListActions;
  fullList: ListState & ListActions;
  placesList: ListState & ListActions;
};

const createListActions = (
  set: (
    partial:
      | RootState
      | Partial<RootState>
      | ((state: WritableDraft<RootState>) => void),
    replace?: false,
  ) => void,
  listType: keyof ListSlice,
): ListActions => ({
  setDensity: (value) =>
    set((state) => {
      state[listType].density =
        typeof value === 'function' ? value(state[listType].density) : value;
    }),
  setSorting: (value) =>
    set((state) => {
      state[listType].sorting =
        typeof value === 'function' ? value(state[listType].sorting) : value;
    }),
  setSummaryRow: (value) =>
    set((state) => {
      state[listType].summaryRow =
        typeof value === 'function' ? value(state[listType].summaryRow) : value;
    }),
  setColumnVisibility: (value) =>
    set((state) => {
      state[listType].columnVisibility =
        typeof value === 'function'
          ? value(state[listType].columnVisibility)
          : value;
    }),
  setColumnPinning: (value) =>
    set((state) => {
      state[listType].columnPinning =
        typeof value === 'function'
          ? value(state[listType].columnPinning)
          : value;
    }),
  setFitWidth: (value) =>
    set((state) => {
      state[listType].fitWidth =
        typeof value === 'function' ? value(state[listType].fitWidth) : value;
    }),
});

export const createListSlice: StateCreator<
  RootState,
  [['zustand/immer', never], never],
  [],
  ListSlice
> = (set) => ({
  compactList: {
    density: 'sm',
    columnPinning: {
      start: ['name'],
      end: ['edit'],
    },
    sorting: [{ id: 'id', desc: true }],
    columnVisibility: {
      select: false,
      id: false,
      time: false,
      sport_type: false,
      moving_time: false,
      average_speed: false,
      elev_high: false,
      elev_low: false,
      weighted_average_watts: false,
      average_watts: false,
      max_watts: false,
      max_heartrate: false,
      kudos_count: false,
      average_heartrate: false,
      edit: false,
      photos: false,
      geometry_state: false,
      regions: false,
    },
    summaryRow: null,
    fitWidth: true,
    ...createListActions(set, 'compactList'),
  },
  fullList: {
    density: 'sm',
    columnPinning: {
      start: ['name'],
      end: ['edit'],
    },
    sorting: [{ id: 'id', desc: true }],
    columnVisibility: {
      id: false,
      time: false,
      sport_type: false,
      moving_time: false,
      elev_high: false,
      elev_low: false,
      weighted_average_watts: false,
      max_watts: false,
      max_heartrate: false,
      kudos_count: false,
      average_heartrate: false,
      edit: false,
      photos: true,
      geometry_state: false,
      regions: false,
    },
    summaryRow: null,
    fitWidth: true,
    ...createListActions(set, 'fullList'),
  },
  placesList: {
    density: 'sm',
    columnPinning: { start: ['name'], end: [] },
    sorting: [{ id: 'latest', desc: true }],
    columnVisibility: {},
    summaryRow: null,
    fitWidth: true,
    ...createListActions(set, 'placesList'),
  },
});
