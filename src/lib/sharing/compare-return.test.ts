import assert from 'node:assert/strict';
import { test } from 'node:test';

import { rememberCompare, takeCompare } from './compare-return';

function storage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}
const path = `/share/recap/${'a'.repeat(43)}/compare`;

void test('the comparison is remembered once', () => {
  const tab = storage();
  rememberCompare(tab, path);
  assert.equal(takeCompare(tab), path);
  assert.equal(takeCompare(tab), null);
});

void test('only a comparison is ever returned to', () => {
  for (const other of [
    '//evil.test',
    'https://evil.test/',
    `${path}/../../..`,
    '/map',
    `/share/${'a'.repeat(43)}`,
  ]) {
    const tab = storage({ 'activitymap.compare-return': other });
    assert.equal(takeCompare(tab), null);
    rememberCompare(tab, other);
    assert.equal(takeCompare(tab), null);
  }
});
