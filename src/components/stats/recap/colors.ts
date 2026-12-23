import { type Sport } from '~/lib/stats/tile-data';
import { categorySettings } from '~/settings/category';

/** The app's sport colors, with the dark purple lifted for the dark stage. */
export const recapColor = (sport: Sport) =>
  sport === 'misc' ? '#A98BD6' : categorySettings[sport].color;
