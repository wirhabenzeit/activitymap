'use client';

import type {
  ActivityPlacesResponse,
  MatchedPlace,
} from '~/contracts/activity-places';

export type PlaceOverrideEditorState = {
  visited: MatchedPlace[];
  removedAuto: MatchedPlace[];
  hasOverrides: boolean;
  canDiscoverNearby: boolean;
  status: ActivityPlacesResponse['status'] | null;
};

export type PlaceSearchCandidate = {
  id: string;
  name: string;
  kinds: MatchedPlace['kinds'];
  longitude: number;
  latitude: number;
  elevationM: number | null;
  distanceFromStartM: number | null;
};

export type NearbyPlaceCandidate = {
  id: string;
  name: string;
  kinds: MatchedPlace['kinds'];
  longitude: number;
  latitude: number;
  elevationM: number | null;
  distanceFromTrackM: number;
  visitDistanceM: number | null;
};

export type PlaceOverridesBridge = {
  editorState: (activityId: string) => Promise<PlaceOverrideEditorState | null>;
  nearbyCandidates: (activityId: string) => Promise<NearbyPlaceCandidate[]>;
  search: (
    activityId: string,
    query: string,
  ) => Promise<PlaceSearchCandidate[]>;
  add: (
    activityId: string,
    placeId: string,
    visitDistanceM?: number | null,
  ) => Promise<void>;
  remove: (activityId: string, placeId: string) => Promise<void>;
  restore: (activityId: string, placeId: string) => Promise<void>;
  reset: (activityId: string) => Promise<void>;
};

const bridges = new Map<string, PlaceOverridesBridge>();
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export function subscribePlaceOverridesBridge(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Register a place-overrides bridge for `scope` and return a release handle
 * that only removes this exact registration. */
export function setPlaceOverridesBridge(
  scope: string,
  bridge: PlaceOverridesBridge | null,
): () => void {
  if (!bridge) {
    bridges.delete(scope);
    notify();
    return () => undefined;
  }
  bridges.set(scope, bridge);
  notify();
  return () => {
    if (bridges.get(scope) === bridge) {
      bridges.delete(scope);
      notify();
    }
  };
}

export function getPlaceOverridesBridge(
  scope: string | undefined,
): PlaceOverridesBridge | null {
  return scope ? (bridges.get(scope) ?? null) : null;
}
