import assert from 'node:assert/strict';
import test from 'node:test';

import { isBrowsingOffline } from './browser-status';

void test('the offline notice needs a complete saved library and a lost connection', () => {
  assert.equal(isBrowsingOffline(true, 'ready', 'complete'), false);
  assert.equal(isBrowsingOffline(true, 'error', 'complete'), false);
  assert.equal(isBrowsingOffline(false, 'ready', 'complete'), true);
  assert.equal(isBrowsingOffline(true, 'offline', 'complete'), true);
  assert.equal(isBrowsingOffline(false, 'offline', 'partial'), false);
  assert.equal(isBrowsingOffline(false, 'offline', undefined), false);
});
