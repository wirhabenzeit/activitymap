import { CompareReturn } from '~/components/share/recap/compare-return';

import { recapShareMetadata } from '../recap/metadata';

/** Where Strava returns to after "Compare with mine" (see
 * `~/lib/sharing/compare-return.ts`). */
export const metadata = recapShareMetadata;

export default function ShareReturnPage() {
  return <CompareReturn />;
}
