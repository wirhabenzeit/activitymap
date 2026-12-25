import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  catalogPath,
  generatedFiles,
  validateCatalog,
} from './generate-presentation.mjs';
import {
  currentCounts,
  literalText,
  loadBaseline,
} from './presentation-literals.mjs';

const catalog = JSON.parse(
  readFileSync(
    new URL('../shared/presentation/catalog.v1.json', import.meta.url),
    'utf8',
  ),
);
const mutate = (change) => {
  const copy = structuredClone(catalog);
  change(copy);
  return copy;
};

test('sport membership is unique, exhaustive and protocol-stable on both clients', () => {
  assert.equal(validateCatalog(catalog).size, 52);
  const source = readFileSync(
    new URL('../src/contracts/sport.ts', import.meta.url),
    'utf8',
  );
  const sports = source
    .split('] as const;')[0]
    .match(/'([^']+)'/g)
    .map((value) => value.slice(1, -1))
    .filter((value) => !value.startsWith('~/'));
  assert.deepEqual([...validateCatalog(catalog)].sort(), sports.sort());
  assert(generatedFiles(catalog).size >= 3);
});
test('invalid semantic references, mappings and membership fail loudly', () => {
  assert.throws(
    () => validateCatalog(mutate((c) => (c.actions.back.message = 'unknown'))),
    /Unknown message/,
  );
  assert.throws(
    () => validateCatalog(mutate((c) => delete c.metrics.distance.iosGlyph)),
    /Missing platform mapping/,
  );
  assert.throws(
    () =>
      validateCatalog(
        mutate((c) => c.categories[1].sports.push(c.categories[0].sports[0])),
      ),
    /Duplicate sport/,
  );
  assert.throws(
    () => validateCatalog(mutate((c) => delete c.messages['action.back'])),
    /Unknown message|Missing message|Cannot/,
  );
});
test('native standalone metrics cannot silently fall back after removing a semantic ID', () => {
  assert.throws(
    () => generatedFiles(mutate((c) => delete c.metrics.max_speed)),
    /Native standalone metric coverage/,
  );
});

test('named arguments and complete plural forms agree before generation', () => {
  assert.throws(
    () =>
      validateCatalog(
        mutate(
          (c) => (c.messages['selection.count'].source = '{total} activities'),
        ),
      ),
    /Placeholder mismatch/,
  );
  assert.throws(
    () =>
      validateCatalog(
        mutate((c) => delete c.messages['selection.count'].plural.one),
      ),
    /Missing plural/,
  );
  assert.throws(
    () =>
      validateCatalog(
        mutate(
          (c) => (c.messages['selection.count'].plural.other = 'Activities'),
        ),
      ),
    /Plural placeholder/,
  );
  assert.throws(
    () =>
      validateCatalog(
        mutate(
          (c) => (c.messages['selection.count'].arguments.count = 'string'),
        ),
      ),
    /Invalid plural argument/,
  );
});
test('native generated resources preserve translator-maintained localizations', () => {
  const translated = {
    strings: {
      'connect.title': {
        localizations: {
          de: {
            stringUnit: { state: 'translated', value: 'Mit Strava verbinden' },
          },
        },
      },
    },
  };
  const strings = JSON.parse(
    generatedFiles(catalog, translated).get(
      'ios/ActivityMap/ActivityMap/Resources/Presentation.xcstrings',
    ),
  ).strings;
  assert.equal(
    strings['selection.count'].localizations.en.variations.plural.one.stringUnit
      .value,
    '%lld activity',
  );
  assert.equal(
    strings['connect.verify.message'].localizations.en.stringUnit.value,
    'Your sign-in was saved. %@',
  );
  assert.equal(strings['connect.title'].extractionState, 'manual');
  assert.equal(
    strings['connect.title'].localizations.de.stringUnit.value,
    'Mit Strava verbinden',
  );
  translated.strings['connect.title'].localizations.de.stringUnit.value =
    'Bad %@';
  assert.throws(
    () => generatedFiles(catalog, translated),
    /Translation placeholder mismatch/,
  );
});
test('a percent sign beside an argument is escaped in the native format', () => {
  const path = 'ios/ActivityMap/ActivityMap/Resources/Presentation.xcstrings';
  const { strings } = JSON.parse(generatedFiles(catalog).get(path));
  assert.equal(
    strings['stats.recap.fact.earth'].localizations.en.stringUnit.value,
    'That is %lld%% of the way around the Earth.',
  );
});
test('directional navigation and contextual export/activation retain distinct semantics', () => {
  assert.equal(catalog.actions.back.mirrorsInRTL, true);
  assert.equal(catalog.actions.close.mirrorsInRTL, false);
  assert.notEqual(
    catalog.actions.exportGPX.message,
    catalog.actions.exportGPX.iosMessage,
  );
  assert.notEqual(
    catalog.actions.select.message,
    catalog.actions.activate.message,
  );
  assert.notEqual(
    catalog.actions.showOnMap.message,
    catalog.actions.clearFiltersAndShowOnMap.message,
  );
});

test('native action variants and export terminology are generated from explicit metadata', () => {
  assert.equal(
    catalog.messages[catalog.actions.exportGPX.iosMessage].source,
    'Export GPX',
  );
  assert.equal(
    catalog.messages[catalog.actions.exportGPX.message].source,
    'Download GPX',
  );
  assert.deepEqual(catalog.actions.activate.iosGlyphVariants, {
    active: 'eye.fill',
    badge: 'eye.fill',
  });
  const invalid = structuredClone(catalog);
  invalid.actions.activate.iosGlyphVariants.active = '';
  assert.throws(
    () => validateCatalog(invalid),
    /Empty native action glyph variant/,
  );
});

test('surfaces moved to the catalogue gain no literal text', () => {
  const baseline = loadBaseline();
  for (const [path, found] of Object.entries(currentCounts(baseline))) {
    const allowed = baseline.files[path];
    const listed = found.map(({ line, text }) => `  ${line}: ${text}`);
    assert(
      found.length <= allowed,
      `${path} has ${found.length} literal texts, ${allowed} allowed. Move new text into ${catalogPath}:\n${listed.join('\n')}`,
    );
    assert.equal(
      found.length,
      allowed,
      `${path} has fewer literal texts than its baseline. Run node scripts/presentation-literals.mjs --update`,
    );
  }
});

test('the literal count sees display text and ignores keys, classes and identifiers', () => {
  const web = literalText(
    'sample.tsx',
    `'use client';
     import { Button } from '~/components/ui/button';
     const label = \`Merge \${count} selected activities\`;
     export const View = () => (
       <Button className="Size-4 flex" aria-label="Close merge" title={message('merge.failed.uploadPageLink')}>
         Done
       </Button>
     );`,
  );
  assert.deepEqual(
    web.map((item) => item.text),
    ['Merge … selected activities', 'Close merge', 'Done'],
  );
  const native = literalText(
    'Sample.swift',
    `Text("Matching “\\(name)”").accessibilityIdentifier("filter-result-count")
     Image(systemName: "arrow.counterclockwise")
     // Text("A comment")
     Text("\\(label) · \\(count) \\(count == 1 ? "activity" : "activities")")
     Toggle("only selected activities", isOn: $on)`,
  );
  assert.deepEqual(
    native.map((item) => item.text),
    ['Matching “…”', 'only selected activities'],
  );
});
