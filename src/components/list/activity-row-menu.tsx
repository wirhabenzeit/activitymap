'use client';

import { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { ActivityShareDialog } from '~/components/share-button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '~/components/ui/dropdown-menu';
import {
  type ActivityMapCommand,
  type MapActionVariant,
  useCanShowOnMap,
} from '~/hooks/use-show-on-map';
import type { Activity } from '~/lib/activity';
import { activityMutationAvailability } from '~/lib/activity-mutation-availability';
import { semanticAction } from '~/lib/presentation/icons';
import { message } from '~/lib/presentation/messages';
import { useShallowStore } from '~/store';

import { useActivityGPXDownload } from './activity-gpx-download';
import { EditActivity } from './edit';

/** Where a row asked for its menu, and where focus returns afterwards. */
export interface RowMenuRequest {
  x: number;
  y: number;
  /** The originating row; focus returns here when the menu closes. */
  origin: HTMLElement;
  /** Shift+F10 or the Menu key: focus the first item, as native menus do. */
  keyboard: boolean;
}

export interface ActivityRowMenuRequest extends RowMenuRequest {
  activity: Activity;
}

type FollowUp = 'edit' | 'share' | null;

function returnFocus(request: RowMenuRequest, activityId: number) {
  // A sort or stream update may have replaced the row while the menu was open.
  const origin = request.origin.isConnected
    ? request.origin
    : request.origin.ownerDocument.querySelector<HTMLElement>(
        `[data-activity-id="${activityId}"]`,
      );
  origin?.focus({ preventScroll: true });
}

/**
 * Single-activity actions for a List or Map result row (#383). Opening or
 * dismissing the menu never changes selection, the active route or the
 * inspected activity; group actions and Clear stay in their own controls.
 * Dialogs opened from the menu outlive it and return focus to the row.
 */
export function ActivityRowMenu({
  request,
  onClose,
  onShowOnMap,
  mapActionVariant,
}: {
  request: ActivityRowMenuRequest | null;
  onClose: () => void;
  /** List only: Map rows already frame their routes in place. */
  onShowOnMap?: ActivityMapCommand;
  mapActionVariant?: (activity: Activity) => MapActionVariant;
}) {
  // Dialogs keep the last activity after the menu itself has closed.
  const [target, setTarget] = useState<ActivityRowMenuRequest | null>(null);
  const [dialog, setDialog] = useState<FollowUp>(null);
  const followUp = useRef<FollowUp>(null);
  if (request && request !== target) setTarget(request);

  if (!target) return null;
  return (
    <>
      <RowMenuContent
        key={`${target.activity.id}:${target.x}:${target.y}`}
        request={target}
        open={request !== null}
        onClose={onClose}
        onSelect={(next) => {
          followUp.current = next;
        }}
        onClosed={() => {
          returnFocus(target, target.activity.id);
          // Opening a dialog only after the menu has released focus lets the
          // dialog restore focus to the row in turn.
          const next = followUp.current;
          followUp.current = null;
          if (next) setDialog(next);
        }}
        onShowOnMap={onShowOnMap}
        mapActionVariant={mapActionVariant}
      />
      <EditActivity
        key={`edit:${target.activity.id}`}
        activity={target.activity}
        open={dialog === 'edit'}
        setOpen={(open) => setDialog(open ? 'edit' : null)}
        trigger={false}
      />
      <ActivityShareDialog
        key={`share:${target.activity.id}`}
        activity={target.activity}
        open={dialog === 'share'}
        onOpenChange={(open) => setDialog(open ? 'share' : null)}
      />
    </>
  );
}

function RowMenuContent({
  request,
  open,
  onClose,
  onSelect,
  onClosed,
  onShowOnMap,
  mapActionVariant,
}: {
  request: ActivityRowMenuRequest;
  open: boolean;
  onClose: () => void;
  onSelect: (followUp: FollowUp) => void;
  onClosed: () => void;
  onShowOnMap?: ActivityMapCommand;
  mapActionVariant?: (activity: Activity) => MapActionVariant;
}) {
  const { activity } = request;
  const { canEdit, editReason, isGuest } = useShallowStore((state) => ({
    ...activityMutationAvailability(state),
    isGuest: state.isGuest,
  }));
  const { canExport, download } = useActivityGPXDownload(activity);
  const hasRoute = useCanShowOnMap(activity);
  const variant = mapActionVariant?.(activity) ?? 'show';
  const edit = semanticAction('edit');
  const share = semanticAction('shareActivity');
  const gpx = semanticAction('exportGPX');
  const map = semanticAction(
    variant === 'show' ? 'showOnMap' : 'clearFiltersAndShowOnMap',
  );
  const noRoute = message('activity.action.noRoute');
  const keyboard = request.keyboard;
  // Open away from the nearest viewport edge. Radix can otherwise anchor a
  // tall menu below a row near the bottom and let it run past the viewport.
  const viewportHeight = typeof window === 'undefined' ? 0 : window.innerHeight;
  // A keyboard row near the bottom can report a bottom edge below the
  // viewport. Keep the anchor itself inside so a tall menu cannot hang past it.
  const anchorY = viewportHeight
    ? Math.min(Math.max(request.y, 8), viewportHeight - 8)
    : request.y;
  const openAbove = viewportHeight > 0 && anchorY > viewportHeight / 2;
  const availableHeight = viewportHeight
    ? Math.max(
        80,
        Math.min(
          viewportHeight - 16,
          (openAbove ? anchorY : viewportHeight - anchorY) - 10,
        ),
      )
    : undefined;
  const focusFirstItem = useCallback(
    (content: HTMLDivElement | null) => {
      if (!content || !keyboard) return;
      // Radix focuses the menu itself; from the keyboard, start on its first
      // item as native menus do.
      const frame = requestAnimationFrame(() =>
        content
          .querySelector<HTMLElement>('[role="menuitem"]:not([data-disabled])')
          ?.focus(),
      );
      return () => cancelAnimationFrame(frame);
    },
    [keyboard],
  );

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      {/* A zero-size anchor at the pointer (or the row, from the keyboard). */}
      {createPortal(
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden
            tabIndex={-1}
            className="pointer-events-none fixed size-0"
            style={{ left: request.x, top: anchorY }}
          />
        </DropdownMenuTrigger>,
        request.origin.ownerDocument.body,
      )}
      <DropdownMenuContent
        align="start"
        side={openAbove ? 'top' : 'bottom'}
        sideOffset={2}
        collisionPadding={8}
        style={availableHeight ? { maxHeight: availableHeight } : undefined}
        className="w-60 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain"
        aria-label={message('activity.action.named', {
          action: 'Actions',
          name: String(activity.name),
        })}
        data-testid="activity-row-menu"
        onContextMenu={(event) => event.preventDefault()}
        ref={focusFirstItem}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
      >
        <DropdownMenuLabel className="truncate text-xs font-medium text-muted-foreground">
          {activity.name}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {onShowOnMap && (
          <DropdownMenuItem
            disabled={!hasRoute}
            title={hasRoute ? undefined : noRoute}
            onSelect={() => onShowOnMap(activity, variant)}
          >
            <map.Icon aria-hidden="true" />
            <span className="grid">
              {map.label}
              {!hasRoute && (
                <span className="text-xs text-muted-foreground">{noRoute}</span>
              )}
            </span>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          disabled={!canEdit}
          title={editReason ?? undefined}
          onSelect={() => onSelect('edit')}
        >
          <edit.Icon aria-hidden="true" />
          <span className="grid">
            {edit.label}
            {!canEdit && editReason && (
              <span className="text-xs text-muted-foreground">
                {editReason}
              </span>
            )}
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!canExport}
          title={canExport ? undefined : noRoute}
          onSelect={() => void download()}
        >
          <gpx.Icon aria-hidden="true" />
          <span className="grid">
            {gpx.label}
            {!canExport && (
              <span className="text-xs text-muted-foreground">{noRoute}</span>
            )}
          </span>
        </DropdownMenuItem>
        {!isGuest && (
          <>
            {/* Creating a link stays apart from downloading a file. */}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onSelect('share')}>
              <share.Icon aria-hidden="true" />
              {share.label}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
