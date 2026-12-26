'use client';

import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';

import type {
  ActivityPlacesResponse,
  MatchedPlace,
} from '~/contracts/activity-places';

import { decodeJwtSubject } from './owner';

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

const editorStateQuery = makeFunctionReference<
  'query',
  { activityId: string },
  PlaceOverrideEditorState | null
>('placeOverrides:editorState');
const searchPlacesQuery = makeFunctionReference<
  'query',
  { activityId: string; query: string },
  PlaceSearchCandidate[]
>('placeOverrides:search');
const removePlaceMutation = makeFunctionReference<
  'mutation',
  { activityId: string; placeId: string },
  null
>('placeOverrides:remove');
const restorePlaceMutation = makeFunctionReference<
  'mutation',
  { activityId: string; placeId: string },
  null
>('placeOverrides:restore');
const resetPlacesMutation = makeFunctionReference<
  'mutation',
  { activityId: string },
  null
>('placeOverrides:reset');
const nearbyCandidatesAction = makeFunctionReference<
  'action',
  { activityId: string },
  NearbyPlaceCandidate[]
>('placeOverridesActions:nearbyCandidates');
const addPlaceAction = makeFunctionReference<
  'action',
  { activityId: string; placeId: string; visitDistanceM?: number | null },
  null
>('placeOverridesActions:add');

/** On-demand HTTP Convex bridge for tabs that do not hold the live sync leader
 * lease (follower tabs, or while falling back to REST). */
export function createOnDemandPlaceOverridesBridge(options: {
  url: string;
  userId: string;
  onMutate?: () => void;
}): PlaceOverridesBridge {
  const authedClient = async () => {
    const { authClient } = await import('~/lib/auth-client');
    const token = (await authClient.token()).data?.token ?? null;
    if (!token || decodeJwtSubject(token) !== options.userId) {
      throw new Error('Could not authenticate with Convex.');
    }
    const client = new ConvexHttpClient(options.url);
    client.setAuth(token);
    return client;
  };
  return {
    editorState: async (activityId) =>
      (await authedClient()).query(editorStateQuery, { activityId }),
    nearbyCandidates: async (activityId) =>
      (await authedClient()).action(nearbyCandidatesAction, { activityId }),
    search: async (activityId, query) =>
      (await authedClient()).query(searchPlacesQuery, { activityId, query }),
    add: async (activityId, placeId, visitDistanceM) => {
      await (
        await authedClient()
      ).action(addPlaceAction, {
        activityId,
        placeId,
        ...(visitDistanceM !== undefined ? { visitDistanceM } : {}),
      });
      options.onMutate?.();
    },
    remove: async (activityId, placeId) => {
      await (
        await authedClient()
      ).mutation(removePlaceMutation, { activityId, placeId });
      options.onMutate?.();
    },
    restore: async (activityId, placeId) => {
      await (
        await authedClient()
      ).mutation(restorePlaceMutation, { activityId, placeId });
      options.onMutate?.();
    },
    reset: async (activityId) => {
      await (
        await authedClient()
      ).mutation(resetPlacesMutation, {
        activityId,
      });
      options.onMutate?.();
    },
  };
}
