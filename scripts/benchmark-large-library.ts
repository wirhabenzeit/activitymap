// Reproducible local measurement of a synthetic large library's compact summary
// delivery, storage, encoding/decoding cost and sync catch-up request counts.
// It builds on the existing compact-stream corpus and production modules.
//
// This is NOT a physical-device, SwiftData/IndexedDB allocation or production
// measurement. It runs the production TypeScript codec, schemas and catch-up
// loop against in-memory data, plus an optional portable Swift codec pass. See
// docs/consolidation/phase4-performance.md for scope and limits.
//
//   node --import tsx scripts/benchmark-large-library.ts [--sizes 2000,5000,10000]
//     [--repetitions 5] [--swift-vectors 2000] [--skip-swift]
//
// Writes output/phase4-performance/measurements.json (git-ignored) and prints
// the report. No network, credentials, database or user data are used.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  copyFile,
  mkdir,
  mkdtemp,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { cpus, tmpdir, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

import type { ActivityDTO } from '../src/contracts/v1/activity';
import {
  type ActivityCompactStreamSummaryDTO,
  type ActivityStreamSummaryDTO,
  type StreamMetadata,
  activityCompactStreamSummaryDTOSchema,
  activityStreamSummaryDTOSchema,
} from '../src/contracts/v1/activity-streams';
import { makeEnvelope } from '../src/contracts/v1/envelope';
import { DEFAULT_PAGE_SIZE } from '../src/contracts/v1/pagination';
import { STREAM_SUMMARY_PREFETCH_BATCH } from '../src/lib/activity-stream-summary';
import {
  type CompactStreamSummary,
  decodeStreamSummary,
  encodeStreamSummary,
} from '../src/lib/streams/compact-summary';
import {
  type CachedStreamSummary,
  canReuseCachedStreamSummary,
} from '../src/lib/streams/summary-cache-record';
import {
  type StreamSummaryStore,
  clearStreamSummarySyncAttempts,
  syncStoredStreamSummaries,
} from '../src/lib/sync/stream-summary-sync';
import type { StreamSummary } from '../src/server/strava/stream-summary';
import { compactStreamCorpus } from './fixtures/compact-stream-corpus';

const root = resolve(import.meta.dirname, '..');
const outputDirectory = join(root, 'output/phase4-performance');
const exec = promisify(execFile);

const flags = process.argv.slice(2);
const flagValue = (name: string) => {
  const inline = flags.find((flag) => flag.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = flags.indexOf(name);
  return index === -1 ? undefined : flags[index + 1];
};
const sizes = (flagValue('--sizes') ?? '2000,5000,10000')
  .split(',')
  .map((value) => Number(value.trim()))
  .filter((value) => Number.isInteger(value) && value > 0);
const repetitions = Number(flagValue('--repetitions') ?? 5);
const swiftVectorCount = Number(flagValue('--swift-vectors') ?? 2000);
const skipSwift = flags.includes('--skip-swift');

/**
 * Deterministic, deliberately broad mixture. Weights approximate a mixed
 * personal library rather than repeating every fixture equally: mostly ordinary
 * GPS rides, a tenth indoors without GPS, a minority with sparse or noisy
 * sensors, and a few outliers. Every named case from #230 is represented.
 */
const MIXTURE = [
  { name: 'smooth-ride', weight: 300 },
  { name: 'short-ride', weight: 250 },
  { name: 'indoor-time-no-gps', weight: 100 },
  { name: 'noisy-power', weight: 80 },
  { name: 'sparse-sensors', weight: 70 },
  { name: 'flat-negative-altitude', weight: 50 },
  { name: 'pauses-irregular-axis', weight: 50 },
  { name: 'long-ride', weight: 50 },
  { name: 'no-axis', weight: 30 },
  { name: 'gps-discontinuity', weight: 20 },
];
const TOTAL_WEIGHT = MIXTURE.reduce((sum, entry) => sum + entry.weight, 0);
const fixtureByName = new Map(
  compactStreamCorpus().map((entry) => [entry.name, entry]),
);

/** Pick a corpus entry deterministically, spreading the mixture by index. */
function fixtureFor(index: number) {
  let slot = (index * 37) % TOTAL_WEIGHT;
  for (const entry of MIXTURE) {
    if (slot < entry.weight) return fixtureByName.get(entry.name)!;
    slot -= entry.weight;
  }
  return fixtureByName.get('smooth-ride')!;
}

/**
 * Shift a rounded series by integer codec units so each activity has a distinct
 * but still exactly representable summary. Dividing through the codec scale
 * keeps the encoder's "no extra precision" check satisfied.
 */
const shift = (values: number[] | undefined, scale: number, delta: number) =>
  values?.map((value) => (Math.round(value * scale) + delta) / scale);

function varySummary(summary: StreamSummary, index: number): StreamSummary {
  const result: StreamSummary = {
    version: summary.version,
    basis: summary.basis,
  };
  const time = shift(summary.time, 1, (index * 3) % 9);
  if (time) result.time = time;
  const distance = shift(summary.distance, 10, (index * 5) % 11);
  if (distance) result.distance = distance;
  const altitude = shift(summary.altitude, 10, ((index * 7) % 25) - 12);
  if (altitude) result.altitude = altitude;
  const wattsDelta = summary.watts?.length
    ? Math.max(
        ((index * 11) % 30) - 15,
        -Math.floor(Math.min(...summary.watts)),
      )
    : 0;
  const watts = shift(summary.watts, 1, wattsDelta);
  if (watts) result.watts = watts;
  const heartrateDelta = summary.heartrate?.length
    ? Math.max(
        ((index * 13) % 20) - 10,
        -Math.floor(Math.min(...summary.heartrate)),
      )
    : 0;
  const heartrate = shift(summary.heartrate, 1, heartrateDelta);
  if (heartrate) result.heartrate = heartrate;
  if (summary.latlng) {
    const latDelta = ((index * 17) % 100) - 50;
    const lngDelta = ((index * 23) % 100) - 50;
    result.latlng = summary.latlng.map(([lat, lng]) => [
      (Math.round(lat * 1e5) + latDelta) / 1e5,
      (Math.round(lng * 1e5) + lngDelta) / 1e5,
    ]);
  }
  return result;
}

const SERIES = [
  'time',
  'distance',
  'altitude',
  'latlng',
  'watts',
  'heartrate',
] as const;

type LibraryEntry = {
  activityId: string;
  startDate: string;
  summary: StreamSummary;
  compact: CompactStreamSummary;
  metadata: StreamMetadata;
  compactDTO: ActivityCompactStreamSummaryDTO;
  legacyDTO: ActivityStreamSummaryDTO;
  compactJSON: string;
  legacyJSON: string;
};

/** Newest-first synthetic library, sized and mixed deterministically. */
function buildLibrary(size: number): LibraryEntry[] {
  const entries: LibraryEntry[] = [];
  const start = Date.UTC(2026, 11, 1);
  for (let index = 0; index < size; index++) {
    const fixture = fixtureFor(index);
    const summary = varySummary(fixture.summary, index);
    const compact = encodeStreamSummary(summary);
    const activityId = String(10_000_000_000 + index);
    const metadata: StreamMetadata = {
      generation: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      revision: '1',
      state: 'current',
      fetch_status: 'succeeded',
      available_types: SERIES.filter((key) => key in summary),
      fetched_at: '2026-10-10T00:00:00.000Z',
      expires_at: null,
    };
    const base = {
      activity_id: activityId,
      metadata,
      last_error: null,
      next_retry_at: null,
    };
    const compactDTO = activityCompactStreamSummaryDTOSchema.parse({
      ...base,
      summary: compact,
    });
    // The legacy reader/writer pair validates full rounded arrays separately.
    const legacyDTO = activityStreamSummaryDTOSchema.parse({
      ...base,
      summary,
    });
    entries.push({
      activityId,
      startDate: new Date(start - index * 60 * 60_000).toISOString(),
      summary,
      compact,
      metadata,
      compactDTO,
      legacyDTO,
      compactJSON: JSON.stringify(compactDTO),
      legacyJSON: JSON.stringify(legacyDTO),
    });
  }
  return entries;
}

const sorted = (values: number[]) => [...values].sort((a, b) => a - b);
const percentile = (values: number[], fraction: number) =>
  values[Math.min(values.length - 1, Math.floor(values.length * fraction))]!;
const distribution = (values: number[]) => {
  const order = sorted(values);
  return {
    min: order[0]!,
    median: percentile(order, 0.5),
    p95: percentile(order, 0.95),
    max: order[order.length - 1]!,
  };
};
const bytes = (value: string) => Buffer.byteLength(value);

/** Round-trip every summary once, outside the timed loops. */
function assertRoundTrips(entries: LibraryEntry[]) {
  for (const entry of entries) {
    assert.deepEqual(encodeStreamSummary(entry.summary), entry.compact);
    assert.deepEqual(decodeStreamSummary(entry.compact), entry.summary);
  }
}

function measureTiming(entries: LibraryEntry[]) {
  const encodeDurations: number[] = [];
  const decodeDurations: number[] = [];
  const encodeStart = performance.now();
  for (const entry of entries) {
    const started = performance.now();
    encodeStreamSummary(entry.summary);
    encodeDurations.push(performance.now() - started);
  }
  const encodeTotalMs = performance.now() - encodeStart;
  const decodeStart = performance.now();
  for (const entry of entries) {
    const started = performance.now();
    decodeStreamSummary(entry.compact);
    decodeDurations.push(performance.now() - started);
  }
  const decodeTotalMs = performance.now() - decodeStart;
  return {
    encodeTotalMs,
    decodeTotalMs,
    encodePerSummaryUs: distribution(encodeDurations.map((ms) => ms * 1000)),
    decodePerSummaryUs: distribution(decodeDurations.map((ms) => ms * 1000)),
  };
}

function batchReport(entries: LibraryEntry[]) {
  const batches: string[] = [];
  for (let start = 0; start < entries.length; start += 100) {
    batches.push(
      JSON.stringify({
        summaries: entries
          .slice(start, start + 100)
          .map((entry) => entry.compactDTO),
      }),
    );
  }
  const largest = batches.reduce(
    (max, batch) => (bytes(batch) > bytes(max) ? batch : max),
    '',
  );
  // A periodic mixture yields evenly mixed batches. Sort by size to also show
  // a plausible worst case: 100 consecutive activities of the largest shape.
  const worstCompact = [...entries]
    .sort((left, right) => bytes(right.compactJSON) - bytes(left.compactJSON))
    .slice(0, 100);
  const worstCompactBody = JSON.stringify({
    summaries: worstCompact.map((entry) => entry.compactDTO),
  });
  const worstLegacyBody = JSON.stringify({
    summaries: worstCompact.map((entry) => entry.legacyDTO),
  });
  return {
    batchCount: batches.length,
    totalBatchBytes: batches.reduce((sum, batch) => sum + bytes(batch), 0),
    largestBatchBytes: bytes(largest),
    largestBatchGzipBytes: gzipSync(largest).length,
    largestBatchBrotliBytes: brotliCompressSync(largest, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 5 },
    }).length,
    worstCaseCompactBatchBytes: bytes(worstCompactBody),
    worstCaseCompactBatchGzipBytes: gzipSync(worstCompactBody).length,
    worstCaseCompactBatchBrotliBytes: brotliCompressSync(worstCompactBody, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 5 },
    }).length,
    worstCaseLegacyBatchBytes: bytes(worstLegacyBody),
  };
}

/**
 * Per-file storage is a filesystem allocation proxy only. It shows the record
 * overhead a packed store (IndexedDB/SwiftData) does not pay per row, and must
 * not be read as native cache size.
 */
async function measureStorage(entries: LibraryEntry[]) {
  const directory = await mkdtemp(join(tmpdir(), 'activitymap-library-'));
  try {
    let apparent = 0;
    let allocated = 0;
    for (const entry of entries) {
      const record = JSON.stringify({
        id: entry.activityId,
        scope: 'auth:benchmark',
        data: entry.compactDTO,
        requestedAgainst: entry.metadata,
      });
      const file = join(directory, `${entry.activityId}.json`);
      await writeFile(file, record);
      const details = await stat(file);
      apparent += details.size;
      allocated += details.blocks * 512;
    }
    const jsonl = join(directory, 'library.jsonl');
    await writeFile(
      jsonl,
      entries.map((entry) => entry.compactJSON).join('\n'),
    );
    const jsonlDetails = await stat(jsonl);
    return {
      perRecordFiles: entries.length,
      apparentBytes: apparent,
      allocatedBytes: allocated,
      allocationOverheadBytes: allocated - apparent,
      jsonlApparentBytes: jsonlDetails.size,
      jsonlAllocatedBytes: jsonlDetails.blocks * 512,
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

type DeliveryRun = {
  ms: number;
  requests: number;
  requestedIds: number;
  deliveredBytes: number;
  cachedSummaries: number;
};

/**
 * Runs the production catch-up loop with an in-process fake store and fetch.
 * Only request counts, delivered bytes and local encode/parse cost are
 * meaningful; no browser quota, IndexedDB write or network latency is modeled.
 */
async function deliveryPass(
  entries: LibraryEntry[],
  userId: string,
  options: { warm?: boolean; changedActivityId?: string } = {},
): Promise<DeliveryRun> {
  const activities = entries.map(
    (entry) =>
      ({
        id: entry.activityId,
        athlete: '1',
        start_date: entry.startDate,
        streams:
          entry.activityId === options.changedActivityId
            ? { ...entry.metadata, revision: '2' }
            : entry.metadata,
      }) as unknown as ActivityDTO,
  );
  const activityById = new Map(activities.map((item) => [item.id, item]));
  const dtoById = new Map(
    entries.map((entry) => [entry.activityId, entry.compactDTO]),
  );
  const cache = new Map<string, CachedStreamSummary>();
  if (options.warm) {
    for (const entry of entries) {
      cache.set(entry.activityId, {
        data: entry.compactDTO,
        requestedAgainst: entry.metadata,
      });
    }
  }
  const store: StreamSummaryStore = {
    async getCachedActivityDTOs() {
      return activities;
    },
    async getCachedStreamSummaries(_scope, ids) {
      const found = new Map<string, CachedStreamSummary>();
      for (const id of ids) {
        const record = cache.get(id);
        if (record) found.set(id, record);
      }
      return found;
    },
    async putCachedStreamSummaries(_scope, records, isCurrent) {
      for (const record of records) {
        const id = record.data.activity_id;
        if (!isCurrent(id)) continue;
        const activity = activityById.get(id);
        if (
          !activity?.streams ||
          !canReuseCachedStreamSummary(record, activity.streams)
        )
          continue;
        cache.set(id, record);
      }
    },
  };
  let requests = 0;
  let requestedIds = 0;
  let deliveredBytes = 0;
  const fetchImpl = async (input: string) => {
    requests += 1;
    const ids = new URL(input, 'http://benchmark.local').searchParams
      .get('ids')!
      .split(',');
    requestedIds += ids.length;
    const summaries = ids.flatMap((id) => {
      const dto = dtoById.get(id);
      if (!dto) return [];
      // The server's response carries the activity's current stream metadata.
      const streams = activityById.get(id)?.streams;
      return [streams ? { ...dto, metadata: streams } : dto];
    });
    const body = JSON.stringify(makeEnvelope({ summaries }));
    deliveredBytes += bytes(body);
    return new Response(body, {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  clearStreamSummarySyncAttempts(userId);
  const started = performance.now();
  await syncStoredStreamSummaries({
    userId,
    signal: AbortSignal.timeout(120_000),
    store,
    fetchImpl,
  });
  return {
    ms: performance.now() - started,
    requests,
    requestedIds,
    deliveredBytes,
    cachedSummaries: cache.size,
  };
}

const deliverySummary = (runs: DeliveryRun[]) => ({
  runs: runs.map((run) => ({
    requests: run.requests,
    requestedIds: run.requestedIds,
    deliveredBytes: run.deliveredBytes,
    cachedSummaries: run.cachedSummaries,
  })),
  durationMs: distribution(runs.map((run) => run.ms)),
});

/**
 * One size in one process so RSS reflects that library rather than every
 * earlier size retained by the same V8 heap.
 */
async function measureSize(size: number) {
  const entries = buildLibrary(size);
  assertRoundTrips(entries);
  const coldRuns: ReturnType<typeof measureTiming>[] = [];
  for (let repetition = 0; repetition < repetitions; repetition++) {
    coldRuns.push(measureTiming(entries));
  }
  const compactBytes = entries.reduce(
    (sum, entry) => sum + bytes(entry.compactJSON),
    0,
  );
  const legacyBytes = entries.reduce(
    (sum, entry) => sum + bytes(entry.legacyJSON),
    0,
  );
  const batches = batchReport(entries);
  const storage = await measureStorage(entries);

  const cold = [];
  for (let run = 0; run < 3; run++)
    cold.push(await deliveryPass(entries, `benchmark-cold-${size}-${run}`));
  const warm = await deliveryPass(entries, `benchmark-warm-${size}`, {
    warm: true,
  });
  const changed = await deliveryPass(entries, `benchmark-changed-${size}`, {
    warm: true,
    changedActivityId: entries[0]!.activityId,
  });

  return {
    activities: size,
    repetitions,
    compactDTOBytes: compactBytes,
    legacyDTOBytes: legacyBytes,
    compactSavingsPercent: 100 * (1 - compactBytes / legacyBytes),
    largestCompactDTOBytes: Math.max(
      ...entries.map((entry) => bytes(entry.compactJSON)),
    ),
    largestLegacyDTOBytes: Math.max(
      ...entries.map((entry) => bytes(entry.legacyJSON)),
    ),
    activityPagesAtDefaultLimit: Math.ceil(size / DEFAULT_PAGE_SIZE),
    summaryBatchesAtProductionLimit: Math.ceil(
      size / STREAM_SUMMARY_PREFETCH_BATCH,
    ),
    batches,
    storage,
    timing: {
      encodeTotalMs: distribution(coldRuns.map((run) => run.encodeTotalMs)),
      decodeTotalMs: distribution(coldRuns.map((run) => run.decodeTotalMs)),
      encodePerSummaryUs: distribution(
        coldRuns.map((run) => run.encodePerSummaryUs.median),
      ),
      decodePerSummaryUs: distribution(
        coldRuns.map((run) => run.decodePerSummaryUs.median),
      ),
    },
    delivery: {
      coldCatchUp: deliverySummary(cold),
      warmPass: deliverySummary([warm]),
      changedActivity: deliverySummary([changed]),
    },
  };
}

const results: Record<string, unknown> = {};
for (const size of sizes) {
  if (flags.includes('--single')) {
    results[String(size)] = await measureSize(size);
  } else {
    const { stdout } = await exec(
      process.execPath,
      [
        '--import',
        'tsx',
        fileURLToPath(import.meta.url),
        '--single',
        `--sizes=${size}`,
        `--repetitions=${repetitions}`,
      ],
      { cwd: root, maxBuffer: 64 * 1024 * 1024 },
    );
    const child = JSON.parse(stdout) as {
      results: Record<string, unknown>;
    };
    results[String(size)] = child.results[String(size)];
  }
}

if (flags.includes('--single')) {
  console.log(
    JSON.stringify({ measuredAt: new Date().toISOString(), results }),
  );
} else {
  let swift: unknown = { skipped: true };
  if (!skipSwift) {
    try {
      const vectors = buildLibrary(swiftVectorCount).map((entry) => ({
        name: entry.activityId,
        summary: entry.summary,
        compact: entry.compact,
      }));
      await mkdir(outputDirectory, { recursive: true });
      const vectorsPath = join(outputDirectory, 'swift-vectors.json');
      await writeFile(vectorsPath, JSON.stringify(vectors));
      const binary = join(outputDirectory, 'large-library-swift-benchmark');
      // swiftc requires top-level code in a file literally named main.swift.
      const entryPoint = join(outputDirectory, 'main.swift');
      await copyFile(
        'scripts/proofs/large-library-benchmark.swift',
        entryPoint,
      );
      await exec(
        'swiftc',
        [
          '-O',
          'ios/ActivityMap/ActivityMap/Networking/DTO/ActivityMapAPI.generated.swift',
          'ios/ActivityMap/ActivityMap/Networking/DTO/APISupport.swift',
          'ios/ActivityMap/ActivityMap/Networking/CompactStreamCodec.swift',
          entryPoint,
          '-o',
          binary,
        ],
        { cwd: root, maxBuffer: 32 * 1024 * 1024 },
      );
      const { stdout } = await exec(
        binary,
        [vectorsPath, String(repetitions)],
        { cwd: root, maxBuffer: 32 * 1024 * 1024 },
      );
      swift = JSON.parse(stdout);
    } catch (error) {
      swift = { error: String(error) };
    }
  }

  const report = {
    measuredAt: new Date().toISOString(),
    command: 'node --import tsx scripts/benchmark-large-library.ts',
    node: process.version,
    platform: `${process.platform}/${process.arch}`,
    host: {
      cpu: cpus()[0]?.model ?? null,
      logicalCpus: cpus().length,
      totalMemoryBytes: totalmem(),
    },
    description:
      'Synthetic mixed corpus through the production compact-summary schemas, codec and catch-up loop. Each library size runs in its own Node process. Bytes are UTF-8 JSON. Timing is local Node wall time over pre-encoded in-memory responses, excluding network latency, IndexedDB/SwiftData allocation, HTTP compression (separately recorded per batch) and physical-device memory. Not production or device acceptance.',
    mixture: MIXTURE,
    sizes,
    repetitions,
    results,
    swift,
  };
  await mkdir(outputDirectory, { recursive: true });
  await writeFile(
    join(outputDirectory, 'measurements.json'),
    JSON.stringify(report, null, 2) + '\n',
  );
  console.log(JSON.stringify(report, null, 2));
}
