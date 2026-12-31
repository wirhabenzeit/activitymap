import { zodToConvex } from 'convex-helpers/server/zod4';
import { v } from 'convex/values';
import { z } from 'zod';

import {
  activityPlacesResponseSchema,
  matchedPlaceSchema,
} from '../../src/contracts/activity-places';
import { activityDTOSchema } from '../../src/contracts/v1/activity';
import { streamMetadataSchema } from '../../src/contracts/v1/activity-streams';
import { photoDTOSchema } from '../../src/contracts/v1/photo';

// Derive storage shapes from the wire contracts. Mutation boundary Zod parsing
// still enforces refinements (IDs, dates and cross-field checks) beyond Convex's
// structural validators.
export const streamMetadataValidator = zodToConvex(streamMetadataSchema);
export const matchedPlaceValidator = zodToConvex(matchedPlaceSchema);
export const placeMatchValidator = zodToConvex(activityPlacesResponseSchema);
export const photoValidator = zodToConvex(photoDTOSchema);
const {
  streams: _streams,
  placeMatches: _matches,
  ...metadataShape
} = activityDTOSchema.shape;
export const activityMetadataValidator = zodToConvex(z.object(metadataShape));

export const activityProjectionValidator = v.object({
  version: v.number(),
  generation: v.optional(v.string()),
  sourceVersion: v.optional(v.string()),
  streams: v.optional(streamMetadataValidator),
  match: v.optional(
    v.object({
      catalogue: v.string(),
      /** The live catalogue revision current when the match started; absent
       * or 0 on matches from before the live catalogue. */
      revision: v.optional(v.number()),
      /** Raw automatic places before user overrides; kept internal so toggling
       * overrides never needs a full re-match. */
      auto: v.optional(v.array(matchedPlaceValidator)),
      /** True when this match only holds manual overrides before any real
       * automatic match has run for the current catalogue/recording. */
      placeholder: v.optional(v.boolean()),
      /** The boundary release the regions were looked up in; absent when
       * they have not been. */
      boundaries: v.optional(v.string()),
      value: placeMatchValidator,
    }),
  ),
});
