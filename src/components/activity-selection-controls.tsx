'use client';

import {
  Check,
  Download,
  ListChecks,
  Loader2,
  SquareCheckBig,
  X,
} from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';

import { ClearFiltersButton } from '~/components/list/browsing-empty-state';
import { SelectionMergeButton } from '~/components/merge/merge-activities-dialog';
import { SelectionShareButton } from '~/components/share-button';
import { Button } from '~/components/ui/button';
import { useToast } from '~/hooks/use-toast';
import type { Activity } from '~/lib/activity';
import {
  selectedActivitiesForExport,
  selectionArchiveAvailability,
} from '~/lib/export-actions';
import {
  buildActivitiesGPXArchive,
  downloadBlob,
  gpxArchiveShortfalls,
} from '~/lib/export-activities-gpx';
import { runGPXExport } from '~/lib/gpx-export-session';
import { message } from '~/lib/presentation/messages';
import { hiddenSelectionCount } from '~/lib/selection-counts';
import { hasStoredLibraryAccess } from '~/lib/stored-library-access';
import { store, useShallowStore } from '~/store';

export function SelectionCount({
  filterIDs,
  filteredCount,
}: {
  filterIDs?: readonly number[];
  filteredCount?: number;
}) {
  const selected = useShallowStore((state) => state.selected);
  const combine = useShallowStore((state) => state.combineSelections);
  const onlySelected = useShallowStore((state) => state.onlySelected);
  const hidden = filterIDs ? hiddenSelectionCount(selected, filterIDs) : 0;
  return (
    <div className="min-w-0 text-sm" aria-live="polite">
      <div className="flex items-center gap-1 font-medium">
        <span className="truncate">
          {hidden > 0
            ? `${selected.length - hidden} of ${selected.length} selected`
            : `${selected.length} selected`}
        </span>
        {onlySelected && (
          <span
            title="Showing selected activities only"
            aria-label="Showing selected activities only"
          >
            <SquareCheckBig
              className="size-3 text-header-background"
              aria-hidden
            />
          </span>
        )}
      </div>
      {(combine ||
        onlySelected ||
        hidden > 0 ||
        filteredCount !== undefined) && (
        <div className="flex items-center gap-2 truncate text-[11px] leading-4 text-muted-foreground">
          {combine ? (
            <span className="text-header-background">Combine on</span>
          ) : onlySelected ? (
            'Selected only'
          ) : hidden > 0 ? (
            <>
              <span className="truncate">
                {message('list.hidden', { count: hidden })}
              </span>
              <ClearFiltersButton className="shrink-0" />
            </>
          ) : (
            `${filteredCount} activities`
          )}
        </div>
      )}
    </div>
  );
}

export function CombineSelectionButton() {
  const combine = useShallowStore((state) => state.combineSelections);
  return (
    <Button
      variant="ghost"
      size="icon"
      className={`size-11 shrink-0 ${combine ? 'bg-header-background/10 text-header-background hover:bg-header-background/15' : ''}`}
      aria-label="Combine selections"
      aria-pressed={combine}
      title={
        combine
          ? 'Combine selections: on. Tap to turn off.'
          : 'Combine selections: off. Tap to add activities.'
      }
      onClick={() => store.getState().setCombineSelections(!combine)}
    >
      <ListChecks className="size-5" />
    </Button>
  );
}

export function ClearSelectionButton() {
  const selected = useShallowStore((state) => state.selected);
  return selected.length > 0 ? (
    <Button
      variant="ghost"
      size="icon"
      className="size-11 shrink-0"
      aria-label="Clear selection"
      title="Clear selection"
      onClick={() => store.getState().clearSelection()}
    >
      <X className="size-4" />
    </Button>
  ) : null;
}

/** Downloads the selected routes as a zip of GPX files, with elevation. */
export function SelectionDownloadButton({
  activities,
}: {
  activities: readonly Activity[];
}) {
  const { toast } = useToast();
  const { isGuest, userId, authSession, stored, selected, combine } =
    useShallowStore((state) => ({
      isGuest: state.isGuest,
      userId: state.user?.id,
      authSession: state.authSession,
      stored: hasStoredLibraryAccess(state.user),
      selected: state.selected,
      combine: state.combineSelections,
    }));
  const [busySession, setBusySession] = useState<number | null>(null);
  const busyRef = useRef<number | null>(null);
  const busy = busySession === authSession;
  const { scope, selectedCount, matchedCount } = selectedActivitiesForExport(
    activities,
    selected,
  );
  const availability = selectionArchiveAvailability({
    isGuest,
    storedLibraryAccess: stored,
    userId,
    combine,
    selectedCount,
    matchedCount,
  });
  if (!availability.available || !userId) return null;
  const label = message('export.zip.actionLabel', { count: scope.length });

  const download = async () => {
    if (busyRef.current === authSession) return;
    busyRef.current = authSession;
    setBusySession(authSession);
    try {
      await runGPXExport(
        store,
        authSession,
        (signal) => buildActivitiesGPXArchive(scope, userId, signal),
        (archive) => {
          if (archive.exported === 0) {
            toast({
              variant: 'destructive',
              title: message('export.zip.nothingTitle'),
              description: message('export.zip.nothingDescription'),
            });
            return;
          }
          downloadBlob(archive.blob, archive.fileName);
          const { notLoaded, skipped, missingElevation } = gpxArchiveShortfalls(
            archive,
            { selectedCount, matchedCount },
          );
          const notes = [
            notLoaded > 0 &&
              message('export.zip.notLoaded', { count: notLoaded }),
            missingElevation > 0 &&
              message('export.zip.missingElevation', {
                count: missingElevation,
              }),
            skipped > 0 &&
              message('export.zip.skippedNoRoute', { count: skipped }),
          ].filter(Boolean);
          toast({
            title: message('export.zip.downloadedTitle', {
              count: archive.exported,
            }),
            description: notes.length ? notes.join('; ') : undefined,
          });
        },
        () => {
          toast({
            variant: 'destructive',
            title: message('export.zip.failedTitle'),
            description: message('export.zip.failedDescription'),
          });
        },
      );
    } finally {
      if (busyRef.current === authSession) {
        busyRef.current = null;
        setBusySession(null);
      }
    }
  };

  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-11 shrink-0"
      aria-label={label}
      title={label}
      disabled={busy}
      onClick={() => void download()}
    >
      {busy ? (
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      ) : (
        <Download className="size-4" aria-hidden="true" />
      )}
    </Button>
  );
}

export function SelectionActionGroup({
  activities,
}: {
  activities: readonly Activity[];
}) {
  return (
    <>
      <SelectionMergeButton activities={activities} />
      <SelectionDownloadButton activities={activities} />
      <SelectionShareButton activities={activities} />
    </>
  );
}

export function SelectionBar({
  filterIDs,
  controls,
  backButton,
  showActions = true,
  activities,
}: {
  filterIDs: number[];
  activities: readonly Activity[];
  controls?: ReactNode;
  backButton?: ReactNode;
  showActions?: boolean;
}) {
  const hasSelection = useShallowStore((state) => state.selected.length > 0);
  if (!hasSelection) return null;
  return (
    <div
      data-selection-bar
      className="flex min-h-12 shrink-0 flex-wrap items-center justify-end border-b bg-background px-2"
    >
      <div
        className={
          backButton
            ? 'flex min-w-0 grow basis-44 items-center gap-1'
            : 'flex min-w-0 grow basis-32 items-center gap-1'
        }
      >
        {backButton ?? <CombineSelectionButton />}
        <SelectionCount filterIDs={filterIDs} />
        {backButton && <CombineSelectionButton />}
      </div>
      {controls}
      <div className="flex shrink-0 items-center">
        {showActions && <SelectionActionGroup activities={activities} />}
        <ClearSelectionButton />
      </div>
    </div>
  );
}

// The sport icon keeps the same footprint in both modes. Only Combine makes
// it an editable selection control and overlays the selected checkmark.
export function ActivitySelectionSymbol({
  id,
  name,
  disabled = false,
  children,
}: {
  id: number;
  name: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  const selected = useShallowStore((state) => state.selected.includes(id));
  const combine = useShallowStore((state) => state.combineSelections);
  if (!combine)
    return (
      <span
        className="flex size-6 shrink-0 items-center justify-center"
        aria-hidden="true"
      >
        {children}
      </span>
    );
  return (
    <Button
      variant="ghost"
      size="icon"
      className={`relative size-6 shrink-0 rounded-md border before:absolute before:-inset-1 ${selected ? 'border-header-background/30 bg-header-background/5' : 'border-border'}`}
      disabled={disabled}
      aria-label={`${selected ? 'Deselect' : 'Select'} ${name}`}
      aria-pressed={selected}
      onClick={(event) => {
        event.stopPropagation();
        store.getState().toggleSelectedActivity(id);
      }}
    >
      {children}
      {selected && (
        <span
          data-selection-checkmark
          className="absolute -right-0.5 -bottom-0.5 flex size-3.5 items-center justify-center rounded-full bg-header-background text-white ring-1 ring-background"
        >
          <Check className="size-2.5" />
        </span>
      )}
    </Button>
  );
}
