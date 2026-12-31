import assert from 'node:assert/strict';
import test from 'node:test';

import { parseMapShareParams } from './map-share';

void test('old shared links keep their other overlays when one was removed', () => {
  const parsed = parseMapShareParams(
    new URLSearchParams('mol=friflytToppturer,nveAvalanche&mz=9'),
  );
  assert.deepEqual(parsed.patch.overlayMaps, ['nveAvalanche']);
});
