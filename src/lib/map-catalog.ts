import catalog from '../../shared/map-catalog.json';

export type BaseMapId = keyof typeof catalog.baseMaps;

export const baseMapGroups = catalog.baseMapGroups.map((group) => ({
  ...group,
  country: 'country' in group ? group.country : undefined,
  maps: group.maps as BaseMapId[],
}));

/** Preserve old shared links and saved selections after consolidating styles. */
export const canonicalBaseMap = (id: BaseMapId): BaseMapId =>
  (catalog.baseMapAliases as Partial<Record<BaseMapId, BaseMapId>>)[id] ?? id;

/** Web-native overlays (not in the shared catalogue) join a shared group here. */
const webOverlayGroupAdditions: Partial<Record<string, string[]>> = {
  norway: ['friflytToppturer'],
};

export const overlayGroups = catalog.overlayGroups.map((group) => ({
  ...group,
  country: 'country' in group ? group.country : undefined,
  overlays: [...group.overlays, ...(webOverlayGroupAdditions[group.id] ?? [])],
}));
/** Skitourenguru stays admin-only until its publishers agree to its use. Before
 * opening it to everyone, tell users in the privacy policy that Cloudflare
 * serves its tiles and sees their IP address and the viewed area. This
 * applies to saved choices and shared links too, not just to the menu. */
export const isOverlayAvailable = (
  id: string,
  user: { features?: { skitourenguru?: boolean } } | null | undefined,
): boolean => id !== 'skitourenguru' || user?.features?.skitourenguru === true;

export const groupedOverlayIDs: ReadonlySet<string> = new Set(
  overlayGroups.flatMap((group) => group.overlays),
);
