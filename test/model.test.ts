import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getScenario, type Scenario } from '../src/shared/scenarios.ts';
import { evaluate } from '../bench/sim.ts';

test('trained model warns ahead of the metro tunnel drop', () => {
  const s = getScenario('metro-tunnel') as Scenario;
  let warned = 0;
  for (let seed = 0; seed < 10; seed++) if (evaluate(s, seed, undefined, 15).leads[0] >= 5) warned++;
  assert.ok(warned >= 8, `warned in ${warned}/10 runs`);
});

test('trained model stays quiet on a healthy link', () => {
  const calm: Scenario = {
    id: 'calm', name: 'calm', description: '', duration: 300,
    points: [{ t: 0, rtt: 80, kbps: 5000, loss: 0, jitter: 20 }, { t: 300, rtt: 80, kbps: 5000, loss: 0, jitter: 20 }],
  };
  let alerts = 0;
  for (let seed = 0; seed < 5; seed++) alerts += evaluate(calm, seed, undefined, 15).alerts;
  assert.ok(alerts <= 1, `${alerts} false alarms in 25 minutes`);
});
