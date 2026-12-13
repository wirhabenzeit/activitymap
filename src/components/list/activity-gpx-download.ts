'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import type { Activity } from '~/lib/activity';
import {
  activityGPXCoordinates,
  activityGPXDocument,
  sampledGPXPoints,
  singleActivityGPXFileName,
} from '~/lib/activity-gpx';
import { downloadBlob } from '~/lib/export-activities-gpx';
import {
  loadCachedGPXSummary,
  loadSingleActivityGPX,
  runGPXExport,
} from '~/lib/gpx-export-session';
import { store, useShallowStore } from '~/store';

/**
 * One single-activity GPX download for detail actions and row menus. The
 * export is fenced to the library session that started it (#227, #639) and
 * aligns track/elevation precedence with native ActivityGPX (#642).
 */
export function useActivityGPXDownload(activity: Activity) {
  const { userId, authSession, isGuest } = useShallowStore((state) => ({
    userId: state.user?.id,
    authSession: state.authSession,
    isGuest: state.isGuest,
  }));
  const coordinates = useMemo(
    () => activityGPXCoordinates(activity),
    [activity],
  );
  const hasPolyline = coordinates.length > 0;
  const effectiveUserId = isGuest ? undefined : userId;
  const [sampledKey, setSampledKey] = useState<string | null>(null);
  const lookupKey =
    !hasPolyline && effectiveUserId
      ? `${authSession}:${effectiveUserId}:${activity.id}:${activity.streamsMetadata?.generation ?? ''}:${activity.streamsMetadata?.revision ?? ''}:${activity.streamsMetadata?.state ?? ''}`
      : null;

  useEffect(() => {
    if (!lookupKey || !effectiveUserId) return;
    let active = true;
    void loadCachedGPXSummary(activity.id, effectiveUserId).then((cached) => {
      if (!active || store.getState().authSession !== authSession) return;
      const points = sampledGPXPoints(
        cached,
        activity.id,
        activity.streamsMetadata,
      );
      setSampledKey(points?.length ? lookupKey : null);
    });
    return () => {
      active = false;
    };
  }, [
    activity.id,
    activity.streamsMetadata,
    authSession,
    effectiveUserId,
    lookupKey,
  ]);

  const canExport =
    hasPolyline || (lookupKey !== null && sampledKey === lookupKey);
  const download = useCallback(async () => {
    if (!canExport) return;
    return runGPXExport(
      store,
      authSession,
      (signal) => loadSingleActivityGPX(activity, effectiveUserId, { signal }),
      (resolved) => {
        if (!resolved.points.length) return;
        const name = String(activity.name);
        const gpxString = activityGPXDocument({
          name,
          time: activity.start_date,
          description: activity.description,
          points: resolved.points,
        });
        const blob = new Blob([gpxString], { type: 'application/gpx+xml' });
        downloadBlob(blob, singleActivityGPXFileName(name));
      },
    );
  }, [activity, authSession, canExport, effectiveUserId]);
  return { canExport, download };
}
