import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

import {
  checkGalleryPhoto,
  galleryPhotoNames,
} from './generate-gallery-photos.mjs';

const repo = resolve(import.meta.dirname, '..');
const builder = join(repo, 'scripts/build-gallery-index.mjs');
function shot(dir, stem, metadata) {
  writeFileSync(join(dir, `${stem}.jpg`), 'image');
  writeFileSync(
    join(dir, `${stem}.json`),
    JSON.stringify({
      scene: 'list',
      title: 'List',
      variant: 'phone',
      width: 402,
      height: 874,
      order: 0,
      ...metadata,
    }),
  );
}
test('pairs both platforms in one figure, keeps unmatched scenes separate, and loads images lazily', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gallery-pair-'));
  try {
    shot(dir, 'list--phone', { fixtureHash: 'same', selectedIDs: [1] });
    shot(dir, 'web-list--phone', {
      platform: 'web',
      fixtureHash: 'same',
      selectedIDs: [1],
    });
    shot(dir, 'native-only--phone', {
      scene: 'native-only',
      title: 'Native-only scene',
    });
    shot(dir, 'web-only--phone', {
      platform: 'web',
      scene: 'web-only',
      title: 'Web-only scene',
    });
    execFileSync(process.execPath, [builder, dir]);
    const html = readFileSync(join(dir, 'index.html'), 'utf8');
    const list = html.match(/<section><h2>List<\/h2>(.*?)<\/section>/s)[1];
    assert.equal((list.match(/<figure/g) || []).length, 1);
    assert.match(list, /<span>iOS<\/span>.*<span>Web<\/span>/s);
    assert.match(list, /Shared fixture and activity state/);
    assert.match(html, /Web: no capture for this scenario/);
    assert.match(html, /iOS: no capture for this scenario/);
    assert.match(html, /loading="lazy"/);
    assert.doesNotMatch(html, /data:image/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
test('mismatched selection cannot be labelled comparable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gallery-state-'));
  try {
    shot(dir, 'list--phone', { fixtureHash: 'same', selectedIDs: [1] });
    shot(dir, 'web-list--phone', {
      platform: 'web',
      fixtureHash: 'same',
      selectedIDs: [],
    });
    execFileSync(process.execPath, [builder, dir]);
    assert.match(
      readFileSync(join(dir, 'index.html'), 'utf8'),
      /Not comparable: fixture or scenario state differs/,
    );
  } finally {
    rmSync(dir, { recursive: true });
  }
});
test('unknown scenario is rejected before an expensive build', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gallery-config-'));
  try {
    const result = spawnSync(
      process.execPath,
      [
        join(repo, 'scripts/gallery-config.mjs'),
        dir,
        join(
          repo,
          'ios/ActivityMap/ActivityMapTests/Gallery/gallery-activities.json',
        ),
        'typo',
      ],
      { encoding: 'utf8' },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Unknown gallery selection: typo/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
test('runner refuses to overwrite an existing capture run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gallery-immutable-'));
  try {
    const marker = join(dir, 'preserve.txt');
    writeFileSync(marker, 'keep');
    const result = spawnSync(
      'bash',
      [
        join(repo, 'scripts/ios-gallery.sh'),
        dir.split('/').at(-1),
        '--web-only',
      ],
      {
        env: { ...process.env, ACTIVITYMAP_GALLERY_ROOT: resolve(dir, '..') },
        encoding: 'utf8',
      },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Run already exists/);
    assert.equal(readFileSync(marker, 'utf8'), 'keep');
  } finally {
    rmSync(dir, { recursive: true });
  }
});
test('incomplete platform coverage fails verification', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gallery-coverage-'));
  try {
    writeFileSync(
      join(dir, 'run.json'),
      JSON.stringify({ scenarios: ['list'], variants: ['phone'] }),
    );
    const result = spawnSync(
      process.execPath,
      [join(repo, 'scripts/verify-gallery.mjs'), dir, 'web'],
      { encoding: 'utf8' },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Missing capture: web-list--phone/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('matched web and iOS scenes declare web routes, shared elevation samples and run metadata', () => {
  const manifest = JSON.parse(
    readFileSync(join(repo, 'shared/gallery-scenarios.json'), 'utf8'),
  );
  for (const [id, expectedPath] of [
    ['list', '/list'],
    ['filters', '/list'],
    ['map-results', '/map'],
    ['map-detail', '/map'],
    ['map-second', '/map'],
    ['list-step', '/list'],
    ['list-detail', '/list'],
    ['list-no-route', '/list'],
    ['share', '/list'],
    ['stats', '/stats/tiles'],
    ['stats-expanded', '/stats/tiles'],
    ['stats-populated', '/stats/tiles'],
    ['stats-drilldown', '/stats/tiles'],
    ['stats-return', '/stats/tiles'],
    ['settings-display', '/list'],
    ['photos-detail', '/list'],
    ['photo-viewer', '/list'],
    ['offline-status', '/list'],
    ['offline-detail', '/list'],
  ]) {
    const scenario = manifest.scenarios.find((s) => s.id === id);
    assert(scenario, `Missing shared scenario: ${id}`);
    assert.equal(
      scenario.webPath,
      expectedPath,
      `Unexpected webPath for ${id}`,
    );
  }
  const listDetail = manifest.scenarios.find((s) => s.id === 'list-detail');
  assert.equal(listDetail.elevation.distance.length, 10);
  assert.equal(listDetail.elevation.altitude.length, 10);
  const mapSecond = manifest.scenarios.find((s) => s.id === 'map-second');
  assert.equal(mapSecond.selectedIDs.length, 4);
  assert.equal(mapSecond.detailID, mapSecond.selectedIDs[1]);
  const listStep = manifest.scenarios.find((s) => s.id === 'list-step');
  assert.equal(listStep.fromID, 20279947341);
  assert.notEqual(listStep.fromID, listStep.detailID);
  for (const id of ['stats-populated', 'stats-drilldown', 'stats-return']) {
    assert.equal(
      manifest.scenarios.find((s) => s.id === id).day,
      '2026-09-23',
      `Missing pinned Stats day for ${id}`,
    );
  }
  assert.equal(
    manifest.scenarios.find((s) => s.id === 'stats-return').activityID,
    20279947341,
  );
  const scene = (id) => manifest.scenarios.find((s) => s.id === id);
  // Both photo scenes show the same activity; the viewer opens its second photo.
  assert.equal(manifest.photos.length, 3);
  assert.equal(scene('photo-viewer').photoID, manifest.photos[1].unique_id);
  assert.equal(scene('photo-viewer').detailID, scene('photos-detail').detailID);
  for (const photo of manifest.photos) {
    assert.match(photo.unique_id, /^gallery-photo-\d$/);
    for (const url of Object.values(photo.urls)) {
      const { hostname, pathname } = new URL(url);
      // `.invalid` never resolves: the bytes can only come from the repository.
      assert.equal(hostname, 'gallery-photos.invalid');
      // Throws unless the committed file holds the generated pixels.
      checkGalleryPhoto(pathname.slice(1));
    }
  }
  assert.deepEqual(
    manifest.photos.map((p) => new URL(Object.values(p.urls)[0]).pathname),
    galleryPhotoNames.map((name) => `/${name}`),
  );
  for (const id of ['offline-status', 'offline-detail'])
    assert.equal(scene(id).offline, true, `${id} must be staged offline`);
  assert.deepEqual(
    scene('offline-detail').elevation,
    scene('list-detail').elevation,
  );
  const statuses = JSON.parse(
    readFileSync(
      join(repo, 'shared/ingestion-status-fixtures.v1.json'),
      'utf8',
    ),
  );
  assert(
    JSON.stringify(statuses).includes(manifest.offline.ingestionStatusScenario),
    'The offline scenes name a missing import-status fixture',
  );

  const dir = mkdtempSync(join(tmpdir(), 'gallery-meta-'));
  try {
    execFileSync(process.execPath, [
      join(repo, 'scripts/gallery-config.mjs'),
      dir,
      join(
        repo,
        'ios/ActivityMap/ActivityMapTests/Gallery/gallery-activities.json',
      ),
      'list,stats',
      'phone,tablet',
      'ActivityMap Local',
    ]);
    const run = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8'));
    assert.equal(run.timezone, 'Europe/Zurich');
    assert.equal(run.units, 'metric');
    assert.equal(run.simulator, 'ActivityMap Local');
    assert.deepEqual(run.scenarios, ['list', 'stats']);
    assert.deepEqual(run.variants, ['phone', 'tablet']);
  } finally {
    rmSync(dir, { recursive: true });
  }

  const webDir = mkdtempSync(join(tmpdir(), 'gallery-web-meta-'));
  try {
    execFileSync(process.execPath, [
      join(repo, 'scripts/gallery-config.mjs'),
      webDir,
      join(
        repo,
        'ios/ActivityMap/ActivityMapTests/Gallery/gallery-activities.json',
      ),
      'list,stats',
      'phone,tablet',
      '',
    ]);
    const run = JSON.parse(readFileSync(join(webDir, 'run.json'), 'utf8'));
    assert.equal('simulator' in run, false);
  } finally {
    rmSync(webDir, { recursive: true });
  }
});

test('combine-gallery records per-variant iOS simulators, omits web simulator and rejects mismatches', () => {
  const root = mkdtempSync(join(tmpdir(), 'gallery-combine-'));
  const webRun = join(root, 'web');
  const phoneRun = join(root, 'ios-phone');
  const tabletRun = join(root, 'ios-tablet');
  const staleRun = join(root, 'ios-stale');
  const combined = join(root, 'combined');
  try {
    for (const dir of [webRun, phoneRun, tabletRun, staleRun]) {
      execFileSync('mkdir', ['-p', dir]);
    }
    const baseRun = {
      commit: 'abc1234',
      dirty: false,
      fixtureHash: 'same-hash',
      library: 'curated',
      timezone: 'Europe/Zurich',
      locale: 'de_CH',
      units: 'metric',
      scenarios: ['map-detail'],
    };
    writeFileSync(
      join(webRun, 'run.json'),
      JSON.stringify({ ...baseRun, variants: ['phone', 'tablet'] }),
    );
    writeFileSync(
      join(phoneRun, 'run.json'),
      JSON.stringify({
        ...baseRun,
        simulator: 'ActivityMap Local',
        variants: ['phone'],
      }),
    );
    writeFileSync(
      join(tabletRun, 'run.json'),
      JSON.stringify({
        ...baseRun,
        simulator: 'iPad Pro 11-inch (M5)',
        variants: ['tablet'],
      }),
    );
    writeFileSync(
      join(staleRun, 'run.json'),
      JSON.stringify({
        ...baseRun,
        commit: 'older999',
        simulator: 'ActivityMap Local',
        variants: ['phone'],
      }),
    );
    const commonCapture = {
      scene: 'map-detail',
      title: 'Map · activity detail',
      order: 2,
      selectedIDs: [20279947341],
      detailID: 20279947341,
      elevationState: 'loaded',
      search: '',
      fixtureHash: 'same-hash',
      commit: 'abc1234',
      dark: false,
    };
    shot(webRun, 'web-map-detail--phone', {
      ...commonCapture,
      platform: 'web',
      variant: 'phone',
      width: 402,
      height: 874,
    });
    shot(webRun, 'web-map-detail--tablet', {
      ...commonCapture,
      platform: 'web',
      variant: 'tablet',
      width: 820,
      height: 1180,
    });
    shot(phoneRun, 'map-detail--phone', {
      ...commonCapture,
      platform: 'ios',
      variant: 'phone',
      width: 402,
      height: 874,
      simulator: 'ActivityMap Local',
    });
    shot(tabletRun, 'map-detail--tablet', {
      ...commonCapture,
      platform: 'ios',
      variant: 'tablet',
      width: 820,
      height: 1180,
      simulator: 'iPad Pro 11-inch (M5)',
    });
    shot(staleRun, 'map-detail--phone', {
      ...commonCapture,
      platform: 'ios',
      variant: 'phone',
      width: 402,
      height: 874,
      commit: 'older999',
      simulator: 'ActivityMap Local',
    });

    execFileSync(process.execPath, [
      join(repo, 'scripts/combine-gallery.mjs'),
      combined,
      webRun,
      phoneRun,
      tabletRun,
    ]);
    const merged = JSON.parse(readFileSync(join(combined, 'run.json'), 'utf8'));
    assert.equal('simulator' in merged, false);
    assert.deepEqual(merged.simulators, {
      phone: 'ActivityMap Local',
      tablet: 'iPad Pro 11-inch (M5)',
    });
    assert.deepEqual(merged.platforms, ['ios', 'web']);
    assert.equal(merged.commit, 'abc1234');
    assert.equal(merged.sources[0].simulator, undefined);

    const mismatchedCommit = spawnSync(
      process.execPath,
      [
        join(repo, 'scripts/combine-gallery.mjs'),
        join(root, 'bad-commit'),
        webRun,
        staleRun,
      ],
      { encoding: 'utf8' },
    );
    assert.notEqual(mismatchedCommit.status, 0);
    assert.match(mismatchedCommit.stderr, /Revision mismatch/);

    // Verifier catches elevation-state mismatch between iOS and web captures.
    const elevationMismatchDir = join(root, 'elevation-mismatch');
    execFileSync('cp', ['-R', combined, elevationMismatchDir]);
    const iosCapturePath = join(elevationMismatchDir, 'map-detail--phone.json');
    const iosCapture = JSON.parse(readFileSync(iosCapturePath, 'utf8'));
    writeFileSync(
      iosCapturePath,
      JSON.stringify({ ...iosCapture, elevationState: null }),
    );
    const elevationMismatch = spawnSync(
      process.execPath,
      [
        join(repo, 'scripts/verify-gallery.mjs'),
        elevationMismatchDir,
        'ios,web',
      ],
      { encoding: 'utf8' },
    );
    assert.notEqual(elevationMismatch.status, 0);
    assert.match(elevationMismatch.stderr, /Elevation state mismatch/);
  } finally {
    rmSync(root, { recursive: true });
  }
});
