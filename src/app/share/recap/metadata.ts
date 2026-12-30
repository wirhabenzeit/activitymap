import type { Metadata } from 'next';

/** Says nothing about whose stats these are: chat apps show it as a preview. */
export const recapShareMetadata: Metadata = {
  title: 'Yearly stats · ActivityMap',
  description: 'A private, time-limited link to one year of activity stats.',
  referrer: 'no-referrer',
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: { index: false, follow: false },
  },
};
