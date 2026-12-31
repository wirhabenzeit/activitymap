import { z } from 'zod';

/** ISO 3166-2, or ISO 3166-1 where only the country is known
 * (docs/activity-regions.md). */
export const regionCodeSchema = z.string().regex(/^[A-Z]{2}(-[A-Z0-9]{1,3})?$/);

/** Web read model. Matching evidence and raw GPS stay on the server. */
export const matchedPlaceSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1),
  kinds: z.array(z.enum(['peak', 'pass', 'hut'])).min(1),
  longitude: z.number().finite().min(-180).max(180),
  latitude: z.number().finite().min(-90).max(90),
  elevationM: z.number().finite().nullable(),
  visits: z
    .array(
      z.object({
        // Only provider distance aligns with the existing distance-based profile.
        // A section-local GPS distance must never be plotted as a global distance.
        distanceM: z.number().finite().nonnegative().nullable(),
      }),
    )
    .min(1),
  source: z.enum(['auto', 'manual']).optional(),
  /** Where the place lies: every side of a border it is on. Absent until
   * looked up. */
  regions: z.array(regionCodeSchema).max(16).optional(),
});
export type MatchedPlace = z.infer<typeof matchedPlaceSchema>;
export const activityPlacesResponseSchema = z.object({
  userId: z.string().min(1),
  activityId: z.string().regex(/^[1-9][0-9]*$/),
  status: z.enum([
    'complete',
    'missing_streams',
    'uncovered',
    'partial',
    'unavailable',
    'pending',
  ]),
  streamGeneration: z.string().nullable(),
  streamRevision: z.string().regex(/^\d+$/),
  catalogueSnapshotId: z.string().nullable(),
  matcherVersion: z.string(),
  matchingVersion: z.string().optional(),
  resultRevision: z.string().nullable().optional(),
  places: z.array(matchedPlaceSchema).max(250),
  /** The regions the route visits, in the order it enters them, whatever
   * `status` says about places. Absent until looked up. */
  regions: z.array(regionCodeSchema).max(64).optional(),
});
export type ActivityPlacesResponse = z.infer<
  typeof activityPlacesResponseSchema
>;
