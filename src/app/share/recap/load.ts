import { notFound } from 'next/navigation';

import { ShareLinkUnavailableError } from '~/server/application/share-links';
import { getSharedRecap } from '~/server/application/share-recaps';

/** Unknown, expired and revoked links are all the same ordinary 404. */
export async function loadSharedRecap(token: string) {
  try {
    return await getSharedRecap(token);
  } catch (error) {
    if (error instanceof ShareLinkUnavailableError) notFound();
    throw error;
  }
}
