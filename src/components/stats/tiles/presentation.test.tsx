import assert from 'node:assert/strict';
import test from 'node:test';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import fixture from '../../../../shared/stats-presentation-fixtures.v1.json';
import { StatsChoices } from './choices';
import { formatShort, statsFormat, tilePalette } from './format';
import { tileView } from './tiles';

for (const row of fixture.axes)
  void test(`step-aware axis: ${row.value}/${row.step}`, () =>
    assert.equal(formatShort(row.value, row.step), row.text));
void test('imperial axes choose precision after conversion', () => {
  const format = statsFormat('imperial');
  assert.notEqual(
    format.formatShort(0.2, 'distance', 0.2),
    format.formatShort(0.4, 'distance', 0.2),
  );
});
void test('compact choice faces stay separate from their larger touch targets', () => {
  for (const compact of [false, true]) {
    const html = renderToStaticMarkup(
      createElement(StatsChoices, {
        label: 'Metric',
        options: ['distance', 'time'],
        value: 'time',
        onChange: () => undefined,
        visibleLabel: String,
        accessibleLabel: String,
        compact,
      }),
    );
    assert.equal((html.match(/tabindex="0"/g) ?? []).length, 1);
    assert.match(html, /aria-pressed="true"/);
    assert.equal((html.match(/min-h-11/g) ?? []).length, 2);
    if (compact) {
      assert.equal((html.match(/pointer-coarse:min-h-11/g) ?? []).length, 2);
      assert.equal((html.match(/pointer-coarse:min-w-11/g) ?? []).length, 2);
      assert.equal((html.match(/data-stats-choice-face/g) ?? []).length, 2);
      assert.match(html, /before:h-8/);
      assert.match(
        html,
        /<span[^>]*data-stats-choice-face[^>]*bg-background[^>]*>time<\/span>/,
      );
      assert.doesNotMatch(html, /<button[^>]*bg-background/);
      assert.equal((html.match(/min-w-7/g) ?? []).length, 2);
    }
  }
});
