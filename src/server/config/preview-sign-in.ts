import { adminAthleteIds } from './admin';
import {
  type ExternalEffectsEnvironment,
  externalEffectsEnabled,
} from './external-effects';

/**
 * The Convex deployment holding the Preview snapshot (`pnpm preview:seed`,
 * docs/preview-sign-in.md).
 */
export const PREVIEW_CONVEX_SITE = 'https://grandiose-mink-27.convex.site';

/**
 * The seeded athlete a Preview may sign in as without Strava, or `null`.
 *
 * This sign-in asks for no credential, so every condition must hold: Vercel
 * says this is a Preview, automated external effects are off, the sign-in
 * store is the Preview deployment, and an admin athlete is configured (the
 * first one listed is used; `pnpm preview:seed` copies the same athletes).
 * Anything missing or unexpected disables it.
 */
export function previewSignInAthleteId(
  environment: ExternalEffectsEnvironment = process.env,
): string | null {
  const [athleteId] = adminAthleteIds(environment);
  if (
    environment.VERCEL_ENV !== 'preview' ||
    externalEffectsEnabled(environment) ||
    environment.ACTIVITYMAP_CONVEX_SITE?.replace(/\/$/, '') !==
      PREVIEW_CONVEX_SITE ||
    athleteId === undefined
  )
    return null;
  return String(athleteId);
}
