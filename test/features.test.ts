import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FeatureTracker } from '../src/sdk/features.ts';

test('stable network gives flat slope and no loss', () => {
  const f = new FeatureTracker();
  for (let i = 0; i < 20; i++) f.push({ t: i * 1000, rtt: 60 + (i % 2) * 4, source: 'probe' });
  const x = f.features();
  assert.ok(Math.abs(x.slope) < 5, `slope ${x.slope}`);
  assert.equal(x.loss, 0);
  assert.ok(x.baseline >= 55 && x.baseline <= 70);
  assert.equal(x.consecutiveTimeouts, 0);
});

test('rising RTT gives a positive slope', () => {
  const f = new FeatureTracker();
  for (let i = 0; i < 10; i++) f.push({ t: i * 1000, rtt: 60, source: 'probe' });
  for (let i = 0; i < 8; i++) f.push({ t: (10 + i) * 1000, rtt: 100 + i * 120, source: 'probe' });
  const x = f.features();
  assert.ok(x.slope > 80, `slope ${x.slope}`);
  assert.ok(x.rttFast > x.rttSlow);
});

test('timeouts count as loss and consecutive failures', () => {
  const f = new FeatureTracker();
  for (let i = 0; i < 8; i++) f.push({ t: i * 1000, rtt: 80, source: 'probe' });
  f.push({ t: 8000, rtt: null, source: 'probe' });
  f.push({ t: 9000, rtt: null, source: 'probe' });
  const x = f.features();
  assert.equal(x.consecutiveTimeouts, 2);
  assert.ok(x.loss > 0.15);
});

test('old samples fall out of the window', () => {
  const f = new FeatureTracker();
  f.push({ t: 0, rtt: 50, source: 'probe' });
  f.push({ t: 120_000, rtt: 50, source: 'probe' });
  assert.equal(f.size, 1);
});
