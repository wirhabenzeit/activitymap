// Fail incomplete or inconsistent runs instead of publishing a deceptively successful gallery.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [dir, platformsArg = 'ios,web'] = process.argv.slice(2);
const platforms = platformsArg.split(',').filter(Boolean);
const run = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8'));
const manifest = JSON.parse(
  readFileSync(
    resolve(import.meta.dirname, '../shared/gallery-scenarios.json'),
    'utf8',
  ),
);

for (const id of run.scenarios) {
  const scenario = manifest.scenarios.find((s) => s.id === id);
  assert(scenario, `Unknown scenario in run.json: ${id}`);
  for (const name of run.variants) {
    const variant = manifest.variants.find((v) => v.name === name);
    assert(variant, `Unknown variant in run.json: ${name}`);
    const capturesByPlatform = {};
    for (const platform of platforms) {
      if (platform === 'web' && !scenario.webPath) continue;
      const stem = `${platform === 'web' ? 'web-' : ''}${id}--${name}`;
      assert(existsSync(join(dir, `${stem}.jpg`)), `Missing capture: ${stem}`);
      const capture = JSON.parse(
        readFileSync(join(dir, `${stem}.json`), 'utf8'),
      );
      assert.equal(
        capture.fixtureHash,
        run.fixtureHash,
        `Wrong fixture: ${stem}`,
      );
      if (run.commit) {
        assert.equal(capture.commit, run.commit, `Wrong revision: ${stem}`);
      }
      assert.deepEqual(
        capture.selectedIDs,
        scenario.selectedIDs,
        `Wrong selection: ${stem}`,
      );
      assert.equal(
        capture.detailID ?? null,
        scenario.detailID ?? null,
        `Wrong detail: ${stem}`,
      );
      assert.equal(
        capture.search ?? '',
        scenario.search ?? '',
        `Wrong search: ${stem}`,
      );
      assert.equal(capture.width, variant.width, `Wrong width: ${stem}`);
      assert.equal(capture.height, variant.height, `Wrong height: ${stem}`);
      assert.equal(capture.dark, variant.dark, `Wrong theme: ${stem}`);
      if (platform === 'web') {
        assert.equal(
          capture.simulator,
          undefined,
          `Web capture must not record a simulator: ${stem}`,
        );
      } else {
        const expectedSimulator = run.simulators?.[name] ?? run.simulator;
        if (expectedSimulator && capture.simulator) {
          assert.equal(
            capture.simulator,
            expectedSimulator,
            `Wrong simulator: ${stem}`,
          );
        }
      }
      capturesByPlatform[platform] = capture;
    }
    if (capturesByPlatform.ios && capturesByPlatform.web) {
      const { ios, web } = capturesByPlatform;
      assert.equal(
        ios.commit,
        web.commit,
        `Revision mismatch between iOS and web for ${id}--${name}`,
      );
      assert.equal(
        ios.fixtureHash,
        web.fixtureHash,
        `Fixture mismatch between iOS and web for ${id}--${name}`,
      );
      assert.equal(
        ios.elevationState ?? null,
        web.elevationState ?? null,
        `Elevation state mismatch between iOS (${ios.elevationState ?? 'none'}) and web (${web.elevationState ?? 'none'}) for ${id}--${name}`,
      );
      assert.equal(
        ios.day ?? null,
        web.day ?? null,
        `Reporting day mismatch between iOS (${ios.day ?? 'none'}) and web (${web.day ?? 'none'}) for ${id}--${name}`,
      );
    }
  }
}
