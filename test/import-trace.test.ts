// Converting a phone recording (from the /record page) into a replayable scenario.
// The trace below is a small synthetic fixture for this test only; it is never added to the app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { convert } from '../bench/import-trace.ts';
import { outages, stateAt, type Scenario } from '../src/shared/scenarios.ts';

const trace = (samples: Array<{ t: number; rtt: number | null; lat?: number; lon?: number }>) => ({
  format: 'webpulse-trace' as const,
  version: 1 as const,
  startedAt: '2026-12-08T10:00:00.000Z',
  probe: 'https://example.test/ping',
  intervalMs: 1000,
  timeoutMs: 2500,
  samples,
});

test('two or more failed checks in a row become an outage; one becomes loss', () => {
  const samples = Array.from({ length: 60 }, (_, t) => ({ t, rtt: [10, 30, 31, 32, 33].includes(t) ? null : 60 }));
  const r = convert(trace(samples));
  assert.equal(r.outages, 1);
  assert.equal(r.points[0].t, 0);
  const s: Scenario = { id: 'x', name: 'x', description: '', duration: r.duration, points: r.points };
  assert.deepEqual(outages(s), [{ start: 30, end: 34 }]);
  assert.equal(stateAt(s, 31).down, true);
  assert.equal(stateAt(s, 40).down, false);
  // The lone failure at 10 s shows up as packet loss right after it, not as an outage.
  assert.ok(stateAt(s, 11).loss > 0);
  assert.equal(stateAt(s, 20).rtt, 60);
});

test('cuts to --from/--to, keeps location as a route, and counts pauses', () => {
  const samples = Array.from({ length: 100 }, (_, t) => ({ t, rtt: 80, lat: 28.6 + t / 1e4, lon: 77.2 }));
  samples.splice(50, 6); // the screen turned off for a few seconds
  const r = convert(trace(samples), 20, 90);
  assert.equal(r.points[0].t, 0);
  assert.ok(r.duration >= 69 && r.duration <= 71);
  assert.ok(r.route.length >= 10);
  assert.equal(r.gaps, 1);
  assert.equal(r.outages, 0);
});
