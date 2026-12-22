/** Stable Strava sport protocol values shared by contracts and client presentation. */
export const sportTypes = [
  'AlpineSki',
  'BackcountrySki',
  'Badminton',
  'Canoeing',
  'ClassicNordicSki',
  'Crossfit',
  'EBikeRide',
  'EMountainBikeRide',
  'Elliptical',
  'Golf',
  'GravelRide',
  'Handcycle',
  'HighIntensityIntervalTraining',
  'Hike',
  'IceSkate',
  'InlineSkate',
  'Kayaking',
  'Kitesurf',
  'MountainBikeRide',
  'NordicSki',
  'Pickleball',
  'Pilates',
  'Racquetball',
  'Ride',
  'RockClimbing',
  'RollerSki',
  'Rowing',
  'Run',
  'Sail',
  'SkateNordicSki',
  'Skateboard',
  'Snowboard',
  'Snowshoe',
  'Soccer',
  'Squash',
  'StairStepper',
  'StandUpPaddling',
  'Surfing',
  'Swim',
  'TableTennis',
  'Tennis',
  'TrailRun',
  'Velomobile',
  'VirtualRide',
  'VirtualRow',
  'VirtualRun',
  'Walk',
  'WeightTraining',
  'Wheelchair',
  'Windsurf',
  'Workout',
  'Yoga',
] as const;

export type SportType = (typeof sportTypes)[number];

const known: ReadonlySet<unknown> = new Set(sportTypes);
export const isSportType = (value: unknown): value is SportType =>
  known.has(value);

/**
 * Installed iOS versions decode `sport_type` as a closed enum and reject a
 * whole page over a value they were built without. A client that knows the
 * sports added since names this version (`SPORT_TYPES_HEADER`, or the
 * `sportTypes` argument of `nativeSync:read`); others get the sport below.
 */
export const SPORT_TYPES_VERSION = '2';
export const SPORT_TYPES_HEADER = 'x-activitymap-sport-types';

/** Serialized JSON with the sports of version 2 replaced by the one they were
 * part of before. Quotes inside a JSON string are escaped, so this cannot
 * match text such as an activity's name. */
export const withEarlierSportTypes = (json: string) =>
  json.replace(
    /"sport_type":"(?:Skate|Classic)NordicSki"/g,
    '"sport_type":"NordicSki"',
  );
