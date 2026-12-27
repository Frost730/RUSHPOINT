import assert from 'node:assert/strict';
import test from 'node:test';
import { effectiveLimit, FRAME_LIMITS, FramePacing, parseFrameLimit, powerMode } from '../../src/client/framePacing.js';

test('Android power limits only lower the requested cap and recover without changing settings', () => {
  assert.equal(powerMode(false, 1), 'normal');
  assert.equal(powerMode(false, 2), 'warm');
  assert.equal(powerMode(true, 2), 'saver');
  assert.equal(powerMode(true, 3), 'hot');
  for (const limit of FRAME_LIMITS) {
    const target = limit || Infinity;
    assert.equal(effectiveLimit(limit, 'normal', false), 30);
    assert.equal(effectiveLimit(limit, 'hot', false), 15);
    assert.equal(effectiveLimit(limit, 'warm', true), Math.min(target, 60));
    assert.equal(effectiveLimit(limit, 'hot', true), Math.min(target, 30));
    assert.equal(effectiveLimit(limit, 'saver', true), Math.min(target, 30));
    assert.equal(effectiveLimit(limit, 'normal', true), limit);
  }
});

test('stable frames during Battery Saver cannot raise resolution above the base scale', () => {
  const pacing = new FramePacing();
  for (let i = 0; i < 900; i++) pacing.shouldDraw(i * 1000 / 60, 30, true, false);
  assert.equal(pacing.fps, 30);
  assert.equal(pacing.scale, 1);
  for (let i = 900; i < 1260; i++) pacing.shouldDraw(i * 1000 / 60, 60, true);
  assert.ok(pacing.scale > 1);
  pacing.reset();
  for (let i = 0; i < 180; i++) pacing.shouldDraw(i * 1000 / 60, 15, false);
  assert.equal(pacing.fps, 15);
});

test('match caps stay on cadence across display rates, including fractional intervals', () => {
  for (const hz of [60, 90, 120, 144]) {
    for (const limit of FRAME_LIMITS) {
      const pacing = new FramePacing();
      let draws = 0;
      for (let i = 0; i < hz * 10; i++) {
        if (pacing.shouldDraw(i * 1000 / hz, limit, false)) draws++;
      }
      const target = Math.min(hz, limit || hz);
      assert.ok(Math.abs(draws - 10 * target) <= 1, `${hz} Hz, cap ${limit}: ${draws} draws`);
      assert.ok(Math.abs(pacing.fps - target) <= 1);
      assert.equal(pacing.scale, 1);
    }
  }
});

test('adaptive rendering respects display limits, reduces sustained load and recovers slowly', () => {
  const pacing = new FramePacing();
  let time = 0;
  const play = (hz: number, seconds: number) => {
    for (let i = 0; i < hz * seconds; i++) {
      pacing.shouldDraw(time, 120, true);
      time += 1000 / hz;
    }
  };
  play(60, 6);
  assert.equal(pacing.scale, 1.1);
  play(30, 1);
  assert.equal(pacing.scale, 1.1);
  play(30, 11);
  assert.equal(pacing.scale, 0.7);
  play(60, 5);
  assert.equal(pacing.scale, 0.7);
  play(60, 43);
  assert.equal(pacing.scale, 1.5);
  assert.equal(pacing.pixelRatio(1, 1), 1);
  assert.equal(pacing.scale, 1);
  assert.equal(pacing.pixelRatio(0.85, 2), 0.85);
  pacing.reset();
  assert.equal(pacing.fps, 0);
});

test('suspension resets the draw deadline and does not count as slow frames', () => {
  const pacing = new FramePacing();
  for (let i = 0; i < 20; i++) pacing.shouldDraw(i * 65, 30, true);
  assert.equal(pacing.shouldDraw(9000, 30, true), true);
  assert.equal(pacing.shouldDraw(9010, 30, true), false);
  assert.equal(pacing.scale, 1);
  for (const bad of [-1, 144, Infinity, '45', null, undefined]) assert.equal(parseFrameLimit(bad), 0);
  assert.equal(parseFrameLimit(45), 45);
});
