'use client';

import {
  Loader2,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import {
  AppDialogBody,
  AppDialogContent,
  AppDialogFooter,
  AppDialogHeader,
} from '~/components/app-dialog';
import { PlaceBadge } from '~/components/places/place-badge';
import { Button } from '~/components/ui/button';
import { Dialog, DialogDescription, DialogTitle } from '~/components/ui/dialog';
import { Input } from '~/components/ui/input';
import {
  useDisplayUnits,
  useFormattingLocale,
} from '~/hooks/use-display-preferences';
import { useToast } from '~/hooks/use-toast';
import type {
  NearbyPlaceCandidate,
  PlaceOverrideEditorState,
  PlaceOverridesBridge,
  PlaceSearchCandidate,
} from '~/lib/sync/place-overrides-client';
import { type UnitSystem, formatMeasurement } from '~/lib/units';

function formatShortDistance(
  metres: number,
  units: UnitSystem,
  locale: string,
): string {
  if (units === 'metric' && metres < 1000) {
    return `${Math.round(metres)} m`;
  }
  return formatMeasurement(metres, 'distance', units, locale);
}

export function EditActivityPlacesDialog({
  activityId,
  activityName,
  open,
  onOpenChange,
  bridge,
}: {
  activityId: string;
  activityName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bridge: PlaceOverridesBridge;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <EditActivityPlacesDialogContent
          activityId={activityId}
          activityName={activityName}
          onClose={() => onOpenChange(false)}
          bridge={bridge}
        />
      )}
    </Dialog>
  );
}

function EditActivityPlacesDialogContent({
  activityId,
  activityName,
  onClose,
  bridge,
}: {
  activityId: string;
  activityName: string;
  onClose: () => void;
  bridge: PlaceOverridesBridge;
}) {
  const units = useDisplayUnits();
  const locale = useFormattingLocale();
  const { toast } = useToast();

  const [state, setState] = useState<PlaceOverrideEditorState | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [nearby, setNearby] = useState<NearbyPlaceCandidate[]>([]);
  const [loadingNearby, setLoadingNearby] = useState(false);
  const [nearbyLoaded, setNearbyLoaded] = useState(false);
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PlaceSearchCandidate[]>(
    [],
  );
  const [searching, setSearching] = useState(false);
  const [pendingKey, setPendingKey] = useState<string | null>(null);

  const loadEditorState = useCallback(async () => {
    const next = await bridge.editorState(activityId);
    setState(next);
    return next;
  }, [activityId, bridge]);

  useEffect(() => {
    let cancelled = false;
    void bridge
      .editorState(activityId)
      .then((loaded) => {
        if (cancelled) return;
        setState(loaded);
        if (loaded?.canDiscoverNearby) {
          setLoadingNearby(true);
          void bridge
            .nearbyCandidates(activityId)
            .then((candidates) => {
              if (cancelled) return;
              setNearby(candidates);
              setNearbyLoaded(true);
              setLoadingNearby(false);
            })
            .catch(() => {
              if (cancelled) return;
              setNearby([]);
              setNearbyLoaded(true);
              setLoadingNearby(false);
            });
        } else {
          setNearby([]);
          setNearbyLoaded(true);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setLoadFailed(true);
        toast({
          title: 'Could not load places',
          description: 'Please try again in a moment.',
          variant: 'destructive',
        });
      });
    return () => {
      cancelled = true;
    };
  }, [activityId, bridge, toast]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setSearching(true);
      void bridge
        .search(activityId, trimmed)
        .then((results) => {
          if (cancelled) return;
          setSearchResults(results);
          setSearching(false);
        })
        .catch(() => {
          if (cancelled) return;
          setSearchResults([]);
          setSearching(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activityId, bridge, query]);

  const handleQueryChange = (value: string) => {
    setQuery(value);
    if (value.trim().length < 2) {
      setSearchResults([]);
      setSearching(false);
    } else {
      setSearching(true);
    }
  };

  const runMutation = async (
    key: string,
    work: () => Promise<void>,
    errorTitle: string,
  ) => {
    if (pendingKey) return;
    setPendingKey(key);
    try {
      await work();
      const refreshed = await loadEditorState();
      const visitedIds = new Set(refreshed?.visited.map((p) => p.id) ?? []);
      setNearby((current) => current.filter((c) => !visitedIds.has(c.id)));
      setSearchResults((current) =>
        current.filter((c) => !visitedIds.has(c.id)),
      );
    } catch {
      toast({
        title: errorTitle,
        description: 'Please try again.',
        variant: 'destructive',
      });
    } finally {
      setPendingKey(null);
    }
  };

  const handleAdd = (placeId: string, visitDistanceM?: number | null) =>
    void runMutation(
      `add:${placeId}`,
      () => bridge.add(activityId, placeId, visitDistanceM),
      'Could not add place',
    );

  const handleRemove = (placeId: string) =>
    void runMutation(
      `remove:${placeId}`,
      () => bridge.remove(activityId, placeId),
      'Could not remove place',
    );

  const handleRestore = (placeId: string) =>
    void runMutation(
      `restore:${placeId}`,
      () => bridge.restore(activityId, placeId),
      'Could not restore place',
    );

  const handleReset = () =>
    void runMutation(
      'reset',
      async () => {
        await bridge.reset(activityId);
        if (state?.canDiscoverNearby) {
          setLoadingNearby(true);
          try {
            const candidates = await bridge.nearbyCandidates(activityId);
            setNearby(candidates);
          } catch {
            // Reset already succeeded; don't report a reset failure if nearby
            // discovery couldn't refresh.
            setNearby([]);
          } finally {
            setLoadingNearby(false);
          }
        }
      },
      'Could not reset places',
    );

  const trimmedQuery = query.trim();
  const showingSearch = trimmedQuery.length >= 2;
  const visited = state?.visited ?? [];
  const removedAuto = state?.removedAuto ?? [];

  return (
    <AppDialogContent closeLabel="Close" className="sm:max-w-lg">
      <AppDialogHeader>
        <DialogTitle>Edit visited places</DialogTitle>
        <DialogDescription className="truncate">
          {activityName}
        </DialogDescription>
      </AppDialogHeader>
      <AppDialogBody className="space-y-5">
        {!state && !loadFailed ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Loading places…
          </div>
        ) : loadFailed && !state ? (
          <p className="rounded-md border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
            Could not load visited places. Please close and try again.
          </p>
        ) : (
          <>
            <section aria-label="Visited places" className="space-y-2">
              <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Visited ({visited.length})
              </h4>
              {visited.length === 0 ? (
                <p className="rounded-md border border-dashed px-3 py-3 text-xs text-muted-foreground">
                  No visited places recorded for this activity.
                </p>
              ) : (
                <ul className="divide-y rounded-md border">
                  {visited.map((place) => {
                    const busy = pendingKey === `remove:${place.id}`;
                    return (
                      <li
                        key={place.id}
                        className="flex items-center gap-2.5 px-3 py-2"
                      >
                        <PlaceBadge place={place} plain className="size-5" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline gap-1.5">
                            <span className="truncate text-sm font-medium">
                              {place.name}
                            </span>
                            {place.elevationM != null && (
                              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                                {formatMeasurement(
                                  place.elevationM,
                                  'elevation',
                                  units,
                                  locale,
                                )}
                              </span>
                            )}
                          </div>
                          <span className="text-xs text-muted-foreground">
                            {place.source === 'manual'
                              ? 'Added manually'
                              : 'Matched automatically'}
                          </span>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={pendingKey !== null}
                          onClick={() => handleRemove(place.id)}
                          aria-label={`Remove ${place.name}`}
                          className="shrink-0 text-muted-foreground hover:text-destructive"
                        >
                          {busy ? (
                            <Loader2
                              className="size-3.5 animate-spin"
                              aria-hidden="true"
                            />
                          ) : (
                            <Trash2 className="size-3.5" aria-hidden="true" />
                          )}
                          <span className="ml-1 text-xs">Remove</span>
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section aria-label="Add a place" className="space-y-3">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  value={query}
                  onChange={(event) => handleQueryChange(event.target.value)}
                  placeholder="Search peaks, passes, huts…"
                  aria-label="Search places to add"
                  className="pr-9 pl-9"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => handleQueryChange('')}
                    aria-label="Clear search"
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              {showingSearch ? (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    Search results
                  </h4>
                  {searching ? (
                    <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
                      <Loader2
                        className="size-3.5 animate-spin"
                        aria-hidden="true"
                      />
                      Searching…
                    </div>
                  ) : searchResults.length === 0 ? (
                    <p className="py-2 text-xs text-muted-foreground">
                      No matching places found.
                    </p>
                  ) : (
                    <ul className="max-h-56 divide-y overflow-y-auto rounded-md border">
                      {searchResults.map((candidate) => {
                        const busy = pendingKey === `add:${candidate.id}`;
                        return (
                          <li
                            key={candidate.id}
                            className="flex items-center gap-2.5 px-3 py-2"
                          >
                            <PlaceBadge
                              place={candidate}
                              plain
                              className="size-5"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-baseline gap-1.5">
                                <span className="truncate text-sm font-medium">
                                  {candidate.name}
                                </span>
                                {candidate.elevationM != null && (
                                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                                    {formatMeasurement(
                                      candidate.elevationM,
                                      'elevation',
                                      units,
                                      locale,
                                    )}
                                  </span>
                                )}
                              </div>
                              {candidate.distanceFromStartM != null && (
                                <span className="text-xs text-muted-foreground tabular-nums">
                                  {formatShortDistance(
                                    candidate.distanceFromStartM,
                                    units,
                                    locale,
                                  )}{' '}
                                  from start
                                </span>
                              )}
                            </div>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={pendingKey !== null}
                              onClick={() => handleAdd(candidate.id)}
                              aria-label={`Add ${candidate.name}`}
                              className="shrink-0"
                            >
                              {busy ? (
                                <Loader2
                                  className="size-3.5 animate-spin"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Plus className="size-3.5" aria-hidden="true" />
                              )}
                              <span className="ml-1 text-xs">Add</span>
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              ) : state?.canDiscoverNearby ? (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    Nearby this route
                  </h4>
                  {loadingNearby ? (
                    <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
                      <Loader2
                        className="size-3.5 animate-spin"
                        aria-hidden="true"
                      />
                      Finding nearby places…
                    </div>
                  ) : nearbyLoaded && nearby.length === 0 ? (
                    <p className="py-1 text-xs text-muted-foreground">
                      No other places found near this route. Try searching by
                      name above.
                    </p>
                  ) : (
                    <ul className="max-h-56 divide-y overflow-y-auto rounded-md border">
                      {nearby.map((candidate) => {
                        const busy = pendingKey === `add:${candidate.id}`;
                        return (
                          <li
                            key={candidate.id}
                            className="flex items-center gap-2.5 px-3 py-2"
                          >
                            <PlaceBadge
                              place={candidate}
                              plain
                              className="size-5"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-baseline gap-1.5">
                                <span className="truncate text-sm font-medium">
                                  {candidate.name}
                                </span>
                                {candidate.elevationM != null && (
                                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                                    {formatMeasurement(
                                      candidate.elevationM,
                                      'elevation',
                                      units,
                                      locale,
                                    )}
                                  </span>
                                )}
                              </div>
                              <span className="text-xs text-muted-foreground tabular-nums">
                                {formatShortDistance(
                                  candidate.distanceFromTrackM,
                                  units,
                                  locale,
                                )}{' '}
                                from track
                              </span>
                            </div>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={pendingKey !== null}
                              onClick={() =>
                                handleAdd(
                                  candidate.id,
                                  candidate.visitDistanceM,
                                )
                              }
                              aria-label={`Add ${candidate.name}`}
                              className="shrink-0"
                            >
                              {busy ? (
                                <Loader2
                                  className="size-3.5 animate-spin"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Plus className="size-3.5" aria-hidden="true" />
                              )}
                              <span className="ml-1 text-xs">Add</span>
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              ) : null}
            </section>

            {removedAuto.length > 0 && (
              <section
                aria-label="Removed automatic matches"
                className="space-y-2"
              >
                <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Removed automatic matches ({removedAuto.length})
                </h4>
                <ul className="divide-y rounded-md border">
                  {removedAuto.map((place) => {
                    const busy = pendingKey === `restore:${place.id}`;
                    return (
                      <li
                        key={place.id}
                        className="flex items-center gap-2.5 px-3 py-2"
                      >
                        <PlaceBadge
                          place={place}
                          plain
                          className="size-5 opacity-60"
                        />
                        <div className="min-w-0 flex-1">
                          <span className="truncate text-sm text-muted-foreground line-through">
                            {place.name}
                          </span>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={pendingKey !== null}
                          onClick={() => handleRestore(place.id)}
                          aria-label={`Restore ${place.name}`}
                          className="shrink-0"
                        >
                          {busy ? (
                            <Loader2
                              className="size-3.5 animate-spin"
                              aria-hidden="true"
                            />
                          ) : (
                            <Undo2 className="size-3.5" aria-hidden="true" />
                          )}
                          <span className="ml-1 text-xs">Restore</span>
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </>
        )}
      </AppDialogBody>
      <AppDialogFooter className="flex-row items-center justify-between gap-2 sm:justify-between">
        <div>
          {state?.hasOverrides && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pendingKey !== null}
              onClick={handleReset}
            >
              {pendingKey === 'reset' ? (
                <Loader2
                  className="mr-1.5 size-3.5 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <RotateCcw className="mr-1.5 size-3.5" aria-hidden="true" />
              )}
              Reset to auto
            </Button>
          )}
        </div>
        <Button type="button" size="sm" onClick={onClose}>
          Done
        </Button>
      </AppDialogFooter>
    </AppDialogContent>
  );
}
