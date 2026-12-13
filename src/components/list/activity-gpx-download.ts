'use client';

import GeoJsonToGpx from '@dwayneparton/geojson-to-gpx';
import type { Feature, LineString } from 'geojson';
import { useCallback, useMemo } from 'react';

import type { Activity } from '~/lib/activity';
import { activityGPXCoordinates } from '~/lib/activity-gpx';
import { downloadBlob } from '~/lib/export-activities-gpx';
import { loadGPXCoordinates, runGPXExport } from '~/lib/gpx-export-session';
import { store, useShallowStore } from '~/store';

/**
 * One single-activity GPX download for detail actions and row menus. The
 * export is fenced to the library session that started it (#227).
 */
export function useActivityGPXDownload(activity: Activity) {
  const { userId, authSession } = useShallowStore((state) => ({
    userId: state.user?.id,
    authSession: state.authSession,
  }));
  const coordinates = useMemo(
    () => activityGPXCoordinates(activity),
    [activity],
  );
  const canExport = coordinates.length > 0;
  const download = useCallback(async () => {
    if (!canExport) return;
    return runGPXExport(
      store,
      authSession,
      () => loadGPXCoordinates(activity, userId),
      (exported) => {
        const name = String(activity.name);
        const geojson: Feature<LineString> = {
          type: 'Feature',
          properties: { name, time: activity.start_date.toISOString() },
          geometry: { type: 'LineString', coordinates: exported },
        };
        const gpx = GeoJsonToGpx(geojson, {
          metadata: {
            name,
            time: activity.start_date.toISOString(),
            desc: activity.description ?? undefined,
          },
        });
        const gpxString = new XMLSerializer().serializeToString(gpx);
        const blob = new Blob([gpxString], { type: 'application/gpx+xml' });
        downloadBlob(blob, `${name}.gpx`);
      },
    );
  }, [activity, authSession, canExport, userId]);
  return { canExport, download };
}
