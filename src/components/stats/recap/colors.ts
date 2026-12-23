import { type Sport } from '~/lib/stats/tile-data';
import { categorySettings } from '~/settings/category';
import { statsRecap } from '~/settings/stats-recap.generated';

const lifted: Partial<Record<Sport, string>> = statsRecap.colors.sports;

/** The app's sport colors, with dark ones lifted for the dark stage. */
export const recapColor = (sport: Sport) =>
  lifted[sport] ?? categorySettings[sport].color;
