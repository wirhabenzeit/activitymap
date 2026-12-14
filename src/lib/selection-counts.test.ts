import assert from 'node:assert/strict';
import test from 'node:test';

import { hiddenSelectionCount } from './selection-counts';

void test('hidden selection count uses the ordinary visible projection once (C10)', () => {
  assert.equal(hiddenSelectionCount([1, 2, 3], [1, 2, 3, 4]), 0);
  assert.equal(hiddenSelectionCount([1, 2, 3], [1, 3]), 1);
  assert.equal(hiddenSelectionCount([1, 2, 3], []), 3);
  // A selected identity that has not streamed in yet is still counted.
  assert.equal(hiddenSelectionCount([1, 2, 99], [1, 2]), 1);
  // Duplicates in the selection set are not meaningful and must not inflate it.
  assert.equal(hiddenSelectionCount([1, 1, 99], [1]), 1);
});
