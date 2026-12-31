'use client';

// Development-only: two synthetic years around Zurich plus one trip, to judge
// the recap's look and pacing without signing in or using real activities.
import polyline from '@mapbox/polyline';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import { useRecapEntry } from '~/components/stats/recap/entry';
import { StatsRecap } from '~/components/stats/recap/host';
import { StatsTileGrid } from '~/components/stats/tiles';
import { StatsActivityInspector } from '~/components/stats/tiles/activity-inspector';
import { activityDTOSchema } from '~/contracts/v1/activity';
import { useShowRegion } from '~/hooks/use-show-place';
import { type Activity } from '~/lib/activity';
import { openActivityInspection } from '~/lib/browsing-history';
import { dayFromISODate } from '~/lib/stats/tile-data';
import { toStatsActivity } from '~/lib/stats/tile-series';
import { dtoToActivity } from '~/lib/sync/v1-mappers';

const today = dayFromISODate('2026-12-23');
const sports = [
  { type: 'Ride', km: 45, speed: 24, climb: 11 },
  { type: 'Run', km: 11, speed: 10.5, climb: 9 },
  { type: 'Hike', km: 13, speed: 3.8, climb: 65 },
  { type: 'BackcountrySki', km: 12, speed: 3.2, climb: 85 },
  { type: 'Workout', km: 0, speed: 0, climb: 0 },
] as const;

const samplePlaces = [
  ['Sample Horn', 'peak', 2904],
  ['Example Peak', 'peak', 2551],
  ['Fixture Ridge', 'peak', 2282],
  ['Test Summit', 'peak', 2104],
  ['Mock Mountain', 'peak', 1898],
  ['Placeholder Top', 'peak', 1797],
  ['Demo Pass', 'pass', 1948],
  ['Sketch Saddle', 'pass', 1550],
  ['Draft Hut', 'hut', 1795],
  ['Stub Lodge', 'hut', 1420],
] as const;

/** Regions by sport and season, whatever the sample's route says. */
function sampleRegions(
  type: string,
  trip: boolean,
  month: number,
  day: number,
) {
  if (trip) return ['ES-IB'];
  if (type === 'BackcountrySki')
    return day % 3 ? ['CH-GR'] : ['CH-VS', 'IT-23'];
  if (type === 'Hike')
    return [['CH-UR'], ['CH-GR', 'AT-8'], ['CH-SZ', 'CH-GL']][day % 3]!;
  return month === 5 && day % 4 === 0 ? ['FR-ARA'] : ['CH-ZH'];
}

function syntheticYears(): Activity[] {
  // A small fixed-seed generator, so every reload shows the same years.
  let seed = 7;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const defaults = Object.fromEntries(
    Object.keys(activityDTOSchema.shape)
      .filter((key) => key !== 'streams')
      .map((key) => [key, null]),
  );
  const result: Activity[] = [];
  for (let day = dayFromISODate('2025-01-01'); day <= today; day += 1) {
    const date = new Date(day * 86_400_000);
    const month = date.getUTCMonth();
    const trip =
      date.getUTCFullYear() === 2026 && month === 9 && date.getUTCDate() < 9;
    if (random() > (trip ? 0.9 : date.getUTCFullYear() === 2026 ? 0.62 : 0.5))
      continue;
    const pick = random();
    const winter = month < 3 || month === 11;
    const sport =
      sports[
        pick < 0.08
          ? 4
          : pick < 0.4
            ? 1
            : pick < 0.62
              ? winter
                ? 3
                : 2
              : winter
                ? 1
                : 0
      ];
    const km = sport.km * (0.5 + random() * 1.3);
    const points: [number, number][] = [];
    if (km > 0) {
      const [lat, lon] = trip
        ? [39.7, 2.8]
        : sport.type === 'Hike' || sport.type === 'BackcountrySki'
          ? [47.05 - random() * 0.15, 8.5 + random() * 0.4]
          : [47.365, 8.526];
      // A wobbly loop back to its start.
      const radius = km / 6.3 / 111;
      const heading = random() * Math.PI * 2;
      const wobble = [random() * 0.5, random() * 0.35, random() * 6];
      for (let step = 0; step <= 90; step += 1) {
        const angle = heading + Math.PI + (step / 90) * Math.PI * 2;
        const reach =
          radius *
          (1 +
            wobble[0]! * Math.sin(angle * 3 + wobble[2]!) +
            wobble[1]! * Math.sin(angle * 7) -
            (wobble[0]! * Math.sin((heading + Math.PI) * 3 + wobble[2]!) +
              wobble[1]! * Math.sin((heading + Math.PI) * 7)) *
              Math.max(0, 1 - Math.min(step, 90 - step) / 8));
        points.push([
          lat + radius * Math.sin(heading) + reach * Math.sin(angle),
          lon + (radius * Math.cos(heading) + reach * Math.cos(angle)) * 1.47,
        ]);
      }
    }
    const start = `${date.toISOString().slice(0, 10)}T${String(7 + Math.floor(random() * 11)).padStart(2, '0')}:15:00.000Z`;
    const visited =
      sport.climb > 20
        ? samplePlaces.filter((_, index) => random() < 0.03 + index * 0.02)
        : [];
    const activity = dtoToActivity(
      activityDTOSchema.parse({
        ...defaults,
        id: String(result.length + 1),
        athlete: '1',
        name: `Sample ${sport.type}`,
        sport_type: sport.type,
        start_date: start,
        start_date_local: start,
        timezone: '(GMT+01:00) Europe/Zurich',
        distance: km * 1000,
        moving_time: Math.round(km ? (km / sport.speed) * 3600 : 2700),
        total_elevation_gain: Math.round(km * sport.climb * (0.6 + random())),
        map_summary_polyline: points.length ? polyline.encode(points) : null,
        geometry_state: 'summary',
        kudos_count: Math.floor(random() * 30 + km / 4),
      }),
    );
    result.push({
      ...activity,
      placeMatches: {
        userId: 'sample',
        activityId: String(activity.id),
        status: 'complete',
        streamGeneration: null,
        streamRevision: '1',
        catalogueSnapshotId: null,
        matcherVersion: 'sample',
        regions: points.length
          ? sampleRegions(sport.type, trip, month, day)
          : [],
        places: visited.map(([name, kind, elevationM]) => ({
          id: name,
          name,
          kinds: [kind],
          longitude: 8.5,
          latitude: 47,
          elevationM,
          visits: [{ distanceM: null }],
        })),
      },
    });
  }
  return result;
}

export default function StatsRecapPreview() {
  const [activities, setActivities] = useState(syntheticYears);
  const [client] = useState(() => new QueryClient());
  const stats = useMemo(() => activities.map(toStatsActivity), [activities]);
  useEffect(() => {
    // Lets the browser check sync a changed library while a card is shown.
    const update = () =>
      setActivities((all) =>
        all.map((item) => ({ ...item, distance: 2 * (item.distance ?? 0) })),
      );
    window.addEventListener('recap-preview:double', update);
    return () => window.removeEventListener('recap-preview:double', update);
  }, []);
  const showRegion = useShowRegion(activities);
  const recap = useRecapEntry(activities, today);
  return (
    <QueryClientProvider client={client}>
      <div className="flex h-dvh flex-col">
        <p className="shrink-0 border-b px-4 py-1 text-xs text-muted-foreground">
          Local preview · synthetic activities · December 23, 2026
        </p>
        <div className="min-h-0 flex-1">
          <StatsActivityInspector activities={activities} preview>
            {(open, detailsOpen, inspection) => (
              <StatsTileGrid
                activities={stats}
                reportingDay={today}
                recap={recap}
                onOpenActivity={open}
                onShowRegion={showRegion}
                detailsOpen={detailsOpen}
                {...inspection}
              />
            )}
          </StatsActivityInspector>
        </div>
        <StatsRecap
          activities={activities}
          status="ready"
          reportingDay={today}
          onOpenActivity={(id) => openActivityInspection('stats', id)}
        />
      </div>
    </QueryClientProvider>
  );
}
