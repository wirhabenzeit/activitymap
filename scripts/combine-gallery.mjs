// Combine multiple gallery runs (e.g. web, iOS phone, iOS tablet) into one
// verified run directory with accurate per-platform simulator metadata.
// Usage: node scripts/combine-gallery.mjs <output-dir> <run-dir-1> <run-dir-2> [...]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';

const [outputDir, ...sourceDirs] = process.argv.slice(2);
assert(
  outputDir && sourceDirs.length > 0,
  'Usage: node scripts/combine-gallery.mjs <output-dir> <run-dir-1> [run-dir-2 ...]',
);
assert(
  !existsSync(outputDir),
  `Combined gallery output already exists: ${outputDir}; choose a new directory`,
);

const repo = resolve(import.meta.dirname, '..');
const manifest = JSON.parse(
  readFileSync(join(repo, 'shared/gallery-scenarios.json'), 'utf8'),
);
const scenarioOrder = manifest.scenarios.map((s) => s.id);
const variantOrder = manifest.variants.map((v) => v.name);

const sources = sourceDirs.map((dir) => {
  const runPath = join(dir, 'run.json');
  assert(existsSync(runPath), `Missing run.json in ${dir}`);
  const run = JSON.parse(readFileSync(runPath, 'utf8'));
  const files = readdirSync(dir);
  const stems = files
    .filter((file) => file.endsWith('.json') && file !== 'run.json')
    .map((file) => file.replace(/\.json$/, ''))
    .filter((stem) =>
      ['.jpg', '.png'].some((ext) => existsSync(join(dir, `${stem}${ext}`))),
    );
  const captures = stems.map((stem) => ({
    stem,
    image: existsSync(join(dir, `${stem}.jpg`)) ? `${stem}.jpg` : `${stem}.png`,
    meta: JSON.parse(readFileSync(join(dir, `${stem}.json`), 'utf8')),
  }));
  return { dir, name: basename(dir), run, captures };
});

const first = sources[0].run;
for (const source of sources.slice(1)) {
  assert.equal(
    source.run.commit,
    first.commit,
    `Revision mismatch between ${sources[0].name} (${first.commit}) and ${source.name} (${source.run.commit})`,
  );
  assert.equal(
    source.run.fixtureHash,
    first.fixtureHash,
    `Fixture hash mismatch between ${sources[0].name} and ${source.name}`,
  );
  assert.equal(
    source.run.timezone ?? 'Europe/Zurich',
    first.timezone ?? 'Europe/Zurich',
    `Timezone mismatch between ${sources[0].name} and ${source.name}`,
  );
  assert.equal(
    source.run.units ?? 'metric',
    first.units ?? 'metric',
    `Units mismatch between ${sources[0].name} and ${source.name}`,
  );
}

mkdirSync(outputDir, { recursive: true });
const seenStems = new Set();
const platforms = new Set();
const scenarios = new Set();
const variants = new Set();
const simulators = {};
const sourceSummaries = [];

for (const source of sources) {
  const sourcePlatforms = new Set();
  const sourceVariants = new Set();
  const sourceScenarios = new Set();
  for (const capture of source.captures) {
    assert(
      !seenStems.has(capture.stem),
      `Duplicate capture ${capture.stem} in ${source.name}`,
    );
    seenStems.add(capture.stem);
    const platform = capture.meta.platform ?? 'ios';
    platforms.add(platform);
    sourcePlatforms.add(platform);
    scenarios.add(capture.meta.scene);
    sourceScenarios.add(capture.meta.scene);
    variants.add(capture.meta.variant);
    sourceVariants.add(capture.meta.variant);
    if (platform === 'ios') {
      const simulator = capture.meta.simulator ?? source.run.simulator;
      if (simulator) {
        if (simulators[capture.meta.variant]) {
          assert.equal(
            simulators[capture.meta.variant],
            simulator,
            `Conflicting iOS simulators for variant ${capture.meta.variant}: ${simulators[capture.meta.variant]} vs ${simulator}`,
          );
        }
        simulators[capture.meta.variant] = simulator;
      }
    }
    copyFileSync(
      join(source.dir, capture.image),
      join(outputDir, capture.image),
    );
    copyFileSync(
      join(source.dir, `${capture.stem}.json`),
      join(outputDir, `${capture.stem}.json`),
    );
  }
  sourceSummaries.push({
    run: source.name,
    platforms: [...sourcePlatforms].sort(),
    variants: [...sourceVariants].sort(
      (a, b) => variantOrder.indexOf(a) - variantOrder.indexOf(b),
    ),
    scenarios: [...sourceScenarios].sort(
      (a, b) => scenarioOrder.indexOf(a) - scenarioOrder.indexOf(b),
    ),
    ...(sourcePlatforms.has('ios') && source.run.simulator
      ? { simulator: source.run.simulator }
      : {}),
    commit: source.run.commit,
    dirty: Boolean(source.run.dirty),
    fixtureHash: source.run.fixtureHash,
  });
}

const combinedRun = {
  commit: first.commit,
  dirty: sources.some((source) => Boolean(source.run.dirty)),
  fixtureHash: first.fixtureHash,
  library: first.library,
  timezone: first.timezone ?? 'Europe/Zurich',
  locale: first.locale ?? 'de_CH',
  units: first.units ?? 'metric',
  platforms: [...platforms].sort(),
  ...(Object.keys(simulators).length ? { simulators } : {}),
  scenarios: [...scenarios].sort(
    (a, b) => scenarioOrder.indexOf(a) - scenarioOrder.indexOf(b),
  ),
  variants: [...variants].sort(
    (a, b) => variantOrder.indexOf(a) - variantOrder.indexOf(b),
  ),
  sources: sourceSummaries,
  createdAt: new Date().toISOString(),
};
writeFileSync(
  join(outputDir, 'run.json'),
  JSON.stringify(combinedRun, null, 2),
);

execFileSync(
  process.execPath,
  [
    join(repo, 'scripts/verify-gallery.mjs'),
    outputDir,
    combinedRun.platforms.join(','),
  ],
  { stdio: 'inherit' },
);
execFileSync(
  process.execPath,
  [join(repo, 'scripts/build-gallery-index.mjs'), outputDir],
  { stdio: 'inherit' },
);
