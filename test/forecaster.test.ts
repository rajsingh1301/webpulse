import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Forecaster } from '../src/sdk/forecaster.ts';
import { DeadZoneMemory } from '../src/sdk/deadzones.ts';

const feed = (fc: Forecaster, rtts: Array<number | null>, start = 0) =>
  rtts.map((rtt, i) => fc.pushSample({ t: start + i * 1000, rtt, source: 'probe' }));

test('healthy network stays green', () => {
  const fc = new Forecaster({ predictive: true });
  const out = feed(fc, Array.from({ length: 30 }, (_, i) => 60 + (i % 3) * 5));
  assert.ok(out.every((f) => f.level === 'green'));
});

test('degrading network raises a warning before going offline', () => {
  const fc = new Forecaster({ predictive: true });
  const healthy = Array.from({ length: 15 }, () => 70);
  const fading = [150, 260, 400, 600, 850, 1100, 1500];
  const out = feed(fc, [...healthy, ...fading, null, null, null]);
  const firstWarn = out.findIndex((f) => f.level === 'amber' || f.level === 'red');
  const firstOffline = out.findIndex((f) => f.level === 'offline');
  assert.ok(firstWarn > 0, 'should warn');
  assert.ok(firstOffline > firstWarn, 'warning must come before offline');
  assert.ok(out[firstWarn].etaSec !== null);
});

test('reactive mode never warns, only goes offline', () => {
  const fc = new Forecaster({ predictive: false });
  const out = feed(fc, [...Array.from({ length: 10 }, () => 70), 400, 900, 1500, null, null]);
  assert.ok(out.every((f) => f.level === 'green' || f.level === 'offline'));
  assert.equal(out.at(-1)?.level, 'offline');
});

test('leaving offline is immediate, stepping down from amber waits', () => {
  const fc = new Forecaster({ predictive: true });
  feed(fc, [...Array.from({ length: 10 }, () => 70), null, null]);
  assert.equal(fc.currentLevel, 'offline');
  const back = fc.pushSample({ t: 12_000, rtt: 90, source: 'probe' });
  assert.notEqual(back.level, 'offline');
});

test('dead-zone memory warns with no RTT degradation', () => {
  const mem = new DeadZoneMemory();
  const fix = { t: 0, lat: 28.6139, lon: 77.209, speed: 12, heading: 90 };
  // Yesterday the connection died ~150 m east of here.
  mem.recordDrop({ t: 0, lat: 28.6139, lon: 77.2105, speed: 12, heading: 90 });
  const fc = new Forecaster({ predictive: true, memory: mem });
  feed(fc, Array.from({ length: 10 }, () => 70));
  fc.pushFix({ ...fix, t: 10_000 });
  const f = fc.evaluate(10_000);
  assert.ok(f.memoryRisk >= 0.35, `memory risk ${f.memoryRisk}`);
  assert.notEqual(f.level, 'green');
  assert.ok(f.etaSec !== null && f.etaSec > 0);
});
