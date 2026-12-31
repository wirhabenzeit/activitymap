import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  countriesOf,
  describeRegions,
  inRegion,
  regionName,
  regionOptions,
} from './regions';

void test('names regions, countries, and codes it does not know', () => {
  assert.equal(regionName('CH-GR'), 'Graubünden');
  assert.equal(regionName('LI'), 'Liechtenstein');
  assert.equal(regionName('CH-XX'), 'CH-XX');
  assert.equal(
    describeRegions(['CH-VS', 'IT-23', 'CH-BE']),
    "Valais, Bern, Switzerland · Valle d'Aosta, Italy",
  );
  assert.equal(describeRegions([]), '');
});

void test('a country filter finds its regions, a region filter only itself', () => {
  assert.ok(inRegion(['CH-VS', 'IT-23'], 'IT'));
  assert.ok(inRegion(['CH-VS', 'IT-23'], 'CH-VS'));
  assert.ok(inRegion(['LI'], 'LI'));
  assert.ok(!inRegion(['CH-VS'], 'CH-BE'));
  assert.ok(!inRegion(undefined, 'CH'));
  assert.deepEqual(countriesOf(['CH-VS', 'IT-23', 'CH-BE']), ['CH', 'IT']);
});

void test('options count an item once per country', () => {
  const [italy, switzerland] = regionOptions([
    ['CH-VS', 'CH-BE'],
    ['CH-VS', 'IT-23'],
    undefined,
  ]);
  assert.deepEqual(
    [italy!.name, italy!.count, switzerland!.name, switzerland!.count],
    ['Italy', 1, 'Switzerland', 2],
  );
  assert.deepEqual(
    switzerland!.regions.map(({ name, count }) => [name, count]),
    [
      ['Bern', 1],
      ['Valais', 2],
    ],
  );
});

void test('the iOS app names regions as the web does', () => {
  const read = (path: string) =>
    readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
  assert.equal(
    read('ios/ActivityMap/ActivityMap/Resources/RegionNames.json'),
    read('shared/region-names.json'),
  );
});
