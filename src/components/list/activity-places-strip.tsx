'use client';

import { useQueryClient } from '@tanstack/react-query';
import { MapPin, Pencil, Plus } from 'lucide-react';
import { useMemo, useState, useSyncExternalStore } from 'react';

import { PlaceSymbol } from '~/components/place-symbol';
import { Button } from '~/components/ui/button';
import { useActivityPlaces } from '~/hooks/use-activity-places';
import {
  useDisplayUnits,
  useFormattingLocale,
} from '~/hooks/use-display-preferences';
import type { Activity } from '~/lib/activity';
import { effectiveResultPlaces } from '~/lib/activity-places';
import { primaryPlaceKind } from '~/lib/place-symbols';
import { authenticatedLibraryScope } from '~/lib/sync/library-owner';
import { requestLibrarySync } from '~/lib/sync/library-sync';
import {
  createOnDemandPlaceOverridesBridge,
  getPlaceOverridesBridge,
  subscribePlaceOverridesBridge,
} from '~/lib/sync/place-overrides-client';
import { activityStreamMetadata } from '~/lib/sync/v1-mappers';
import { formatMeasurement } from '~/lib/units';
import { cn } from '~/lib/utils';
import { useShallowStore } from '~/store';
import { useActivityPlaceFocus } from '~/store/activity-place-focus';

import { EditActivityPlacesDialog } from './edit-activity-places-dialog';

export function ActivityPlacesStrip({
  activity,
  userId,
  readOnly = false,
}: {
  activity: Activity;
  userId: string;
  readOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const units = useDisplayUnits();
  const locale = useFormattingLocale();
  const activityId = String(activity.id);
  const matched = useActivityPlaces(
    activityId,
    activityStreamMetadata(activity),
  );
  const places = effectiveResultPlaces(matched.data);
  const queryClient = useQueryClient();
  const convexLiveUrl = useShallowStore((state) => state.user?.convexLive?.url);
  const scope = authenticatedLibraryScope(userId);
  const liveBridge = useSyncExternalStore(
    subscribePlaceOverridesBridge,
    () => getPlaceOverridesBridge(scope),
    () => null,
  );
  const onDemandBridge = useMemo(
    () =>
      convexLiveUrl
        ? createOnDemandPlaceOverridesBridge({
            url: convexLiveUrl,
            userId,
            onMutate: () => {
              void requestLibrarySync(queryClient, scope).catch(
                () => undefined,
              );
            },
          })
        : null,
    [convexLiveUrl, queryClient, scope, userId],
  );
  const bridge = liveBridge ?? onDemandBridge;
  const canEdit = Boolean(bridge && !readOnly);
  const focus = useActivityPlaceFocus((state) => state.focus);

  if (places.length === 0 && !canEdit) return null;

  return (
    <>
      <section aria-label="Visited places" className="space-y-2 border-t pt-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
            <MapPin className="size-4" aria-hidden="true" />
            Places
            {places.length > 0 && (
              <span className="text-xs font-normal text-muted-foreground tabular-nums">
                {places.length}
              </span>
            )}
          </h3>
          {canEdit && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => setOpen(true)}
            >
              {places.length > 0 ? (
                <>
                  <Pencil className="size-3" aria-hidden="true" />
                  Edit
                </>
              ) : (
                <>
                  <Plus className="size-3.5" aria-hidden="true" />
                  Add place
                </>
              )}
            </Button>
          )}
        </div>
        {places.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {places.map((place) => {
              const isFocused =
                focus?.userId === userId &&
                focus.activityId === activityId &&
                focus.placeId === place.id;
              return (
                <button
                  key={place.id}
                  type="button"
                  aria-pressed={isFocused}
                  onClick={() => {
                    const placeFocus = useActivityPlaceFocus.getState();
                    if (isFocused) {
                      useActivityPlaceFocus.setState({ focus: null });
                    } else {
                      placeFocus.setFocus({
                        userId,
                        activityId,
                        placeId: place.id,
                        visitIndex: 0,
                        source: 'profile',
                      });
                    }
                  }}
                  className={cn(
                    'inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors',
                    isFocused
                      ? 'border-header-background bg-header-background/10 text-foreground'
                      : 'border-border bg-muted/40 text-foreground hover:bg-muted',
                  )}
                >
                  <PlaceSymbol
                    kind={primaryPlaceKind(place)}
                    className="size-3 shrink-0 text-muted-foreground"
                  />
                  <span className="truncate font-medium">{place.name}</span>
                  {place.elevationM != null && (
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {formatMeasurement(
                        place.elevationM,
                        'elevation',
                        units,
                        locale,
                      )}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            No visited places recorded.
          </p>
        )}
      </section>
      {bridge && (
        <EditActivityPlacesDialog
          activityId={activityId}
          activityName={activity.name}
          open={open}
          onOpenChange={setOpen}
          bridge={bridge}
        />
      )}
    </>
  );
}
