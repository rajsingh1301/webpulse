import { test } from 'node:test';
import assert from 'node:assert/strict';
import { intervalFor, runNowOnChange, SyncScheduler } from '../src/sdk/scheduler.ts';

test('predictive sync slows down at amber and pauses at red/offline', () => {
  assert.equal(intervalFor('green', 'predictive', 15000, 30000), 15000);
  assert.equal(intervalFor('amber', 'predictive', 15000, 30000), 30000);
  assert.equal(intervalFor('red', 'predictive', 15000, 30000), null);
  assert.equal(intervalFor('offline', 'predictive', 15000, 30000), null);
});

test('reactive sync only pauses when offline', () => {
  assert.equal(intervalFor('amber', 'reactive', 15000, 30000), 15000);
  assert.equal(intervalFor('red', 'reactive', 15000, 30000), 15000);
  assert.equal(intervalFor('offline', 'reactive', 15000, 30000), null);
});

test('immediate runs: before a predicted drop and after recovery', () => {
  assert.equal(runNowOnChange('green', 'amber', 'predictive'), true);
  assert.equal(runNowOnChange('amber', 'red', 'predictive'), false);
  assert.equal(runNowOnChange('offline', 'red', 'predictive'), true);
  assert.equal(runNowOnChange('red', 'green', 'predictive'), true);
  assert.equal(runNowOnChange('green', 'amber', 'reactive'), false);
  assert.equal(runNowOnChange('offline', 'green', 'reactive'), true);
});

test('scheduler runs on its interval, runs now on a predicted drop, and pauses', async () => {
  let runs = 0;
  const s = new SyncScheduler('predictive');
  s.add('orders', () => runs++, { healthy: 40, atRisk: 1000 });
  s.start('green');
  await new Promise((r) => setTimeout(r, 130));
  assert.ok(runs >= 2, `ran ${runs} times on a healthy link`);
  const before = runs;
  assert.equal(s.setLevel('green', 'amber'), true);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(runs, before + 1, 'one immediate run before the drop');
  s.setLevel('amber', 'red');
  assert.equal(s.info()[0].everyMs, null);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(runs, before + 1, 'paused while the drop is imminent');
  s.stop();
});
