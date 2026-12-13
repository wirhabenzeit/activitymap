'use client';

import type { ActivityDTO } from '~/contracts/v1/activity';

import {
  type ExpectedLibraryOwner,
  assertActivityOwner,
  resolveExpectedOwner,
} from './owner';

/**
 * Live preview owners hold activity cards without the detailed polyline.
 * Views that need it (GPX export) ask the live library for the full activity.
 */
type DetailLoader = (id: string) => Promise<ActivityDTO | null>;
const loaders = new Map<string, DetailLoader>();

/** Register a loader for `scope` and return a release handle that only removes
 * this exact registration (so a retired session cannot clobber a newer one). */
export function setLiveDetailLoader(
  scope: string,
  loader: DetailLoader | null,
): () => void {
  if (!loader) {
    loaders.delete(scope);
    return () => undefined;
  }
  loaders.set(scope, loader);
  return () => {
    if (loaders.get(scope) === loader) loaders.delete(scope);
  };
}

/** The full activity when a live library serves this scope, else null. */
export async function loadLiveActivityDetail(
  scope: string,
  id: string,
  expectedOwner?: ExpectedLibraryOwner,
) {
  const loader = loaders.get(scope);
  if (!loader) return null;
  const detail = await loader(id);
  if (!detail) return null;
  const expected = resolveExpectedOwner(scope, expectedOwner);
  if (expected) assertActivityOwner(expected, detail);
  return detail;
}
