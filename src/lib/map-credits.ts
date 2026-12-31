type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;

/** Below this width the credits would wrap into a tall column. */
const MIN_CREDIT_WIDTH = 240;

export type MapCreditInsets = { right: number; bottom: number };

/**
 * How far to move MapLibre's bottom controls so the results panel does not
 * cover the map credits: beside the panel when there is room, otherwise
 * above it.
 */
export function mapCreditInsets(map: Box, panel: Box | null): MapCreditInsets {
  if (!panel || panel.right <= panel.left || panel.bottom <= panel.top)
    return { right: 0, bottom: 0 };
  return panel.left - map.left >= MIN_CREDIT_WIDTH
    ? { right: Math.max(0, map.right - panel.left), bottom: 0 }
    : { right: 0, bottom: Math.max(0, map.bottom - panel.top) };
}

/** Must equal the credit in shared/map-styles/build-styles.mjs (Topo Light). */
export const MAPTERHORN_CREDIT =
  '<a href="https://mapterhorn.com/attribution/" target="_blank">© Mapterhorn and elevation data providers</a>';
