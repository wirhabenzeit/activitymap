import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';

import type { Map as MapLibreMap } from 'maplibre-gl';

import { onSingleTap } from './map-single-tap';

const setup = (t: TestContext) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10_000 });
  const listeners = new Map<string, () => void>();
  const map = {
    on: (type: string, listener: () => void) => listeners.set(type, listener),
    off: (type: string) => listeners.delete(type),
  } as unknown as MapLibreMap;
  let taps = 0;
  const stop = onSingleTap(map, () => taps++);
  const fire = (type: string) => listeners.get(type)?.();
  return {
    fire,
    stop,
    taps: () => taps,
    wait: (ms: number) => t.mock.timers.tick(ms),
  };
};

void test('a mouse click is reported at once', (t) => {
  const { fire, taps } = setup(t);
  fire('click');
  assert.equal(taps(), 1);
});

void test('a single tap is reported after the time for a second one', (t) => {
  const { fire, taps, wait } = setup(t);
  fire('touchstart');
  fire('click');
  assert.equal(taps(), 0);
  wait(299);
  assert.equal(taps(), 0);
  wait(1);
  assert.equal(taps(), 1);
});

void test('a double tap or tap, hold and slide is not a single tap', (t) => {
  const { fire, taps, wait } = setup(t);
  fire('touchstart');
  fire('click');
  wait(150);
  fire('touchstart');
  wait(2000);
  assert.equal(taps(), 0);
});

void test('a waiting tap is dropped when listening stops', (t) => {
  const { fire, stop, taps, wait } = setup(t);
  fire('touchstart');
  fire('click');
  stop();
  wait(1000);
  assert.equal(taps(), 0);
});

void test('a second touch held up by a busy page still counts', (t) => {
  const { fire, taps, wait } = setup(t);
  fire('touchstart');
  fire('click');
  // The page is busy: time passes without timers or touches being reported.
  t.mock.timers.setTime(10_900);
  // Then the late timer runs before the queued touch.
  wait(1);
  assert.equal(taps(), 0);
  fire('touchstart');
  wait(2000);
  assert.equal(taps(), 0);
});
