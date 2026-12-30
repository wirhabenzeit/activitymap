import { message } from '~/lib/presentation/messages';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** How long a share link may last, shortest first. */
export const EXPIRY_OPTIONS = [
  { hours: 1, ms: HOUR_MS },
  { days: 1, ms: DAY_MS },
  { days: 3, ms: 3 * DAY_MS },
  { days: 7, ms: 7 * DAY_MS },
  { days: 14, ms: 14 * DAY_MS },
  { days: 30, ms: 30 * DAY_MS },
] as const;

export const expiryLabel = (option: (typeof EXPIRY_OPTIONS)[number]) =>
  'hours' in option
    ? message('sharing.expiryHours', { count: option.hours })
    : message('sharing.expiryDays', { count: option.days });
