/**
 * Trains the drop-risk model (logistic regression) on procedurally generated
 * network traces, then evaluates the complete Forecaster on the five named
 * scenarios, which are never used for training.
 *
 *   npm run train
 *
 * Writes src/sdk/weights.ts and bench/results/model.json.
 */
import { writeFile, mkdir } from 'node:fs/promises';
import { SCENARIOS, type Scenario } from '../src/shared/scenarios.ts';
import { FEATURE_NAMES, sigmoid, type ModelWeights } from '../src/sdk/model.ts';
import { median } from '../src/shared/metrics.ts';
import { evaluate, examples, syntheticScenario, type Example } from './sim.ts';

const HORIZON = 15;
const TRAIN_TRACES = 400;
const EVAL_SEEDS = 20;

/**
 * Logistic regression fitted with Newton's method (IRLS): a handful of
 * iterations is enough for 6 features. `posWeight` mildly up-weights the
 * rarer pre-drop samples; `l2` keeps the weights small and stable.
 */
function train(data: Example[], posWeight = 1.5, l2 = 1e-2, iterations = 25): ModelWeights {
  const d = data[0].x.length + 1; // + bias
  const beta = new Array<number>(d).fill(0);
  for (let it = 0; it < iterations; it++) {
    const g = new Array<number>(d).fill(0);
    const H = Array.from({ length: d }, () => new Array<number>(d).fill(0));
    for (const e of data) {
      const x = [...e.x, 1];
      let z = 0;
      for (let i = 0; i < d; i++) z += beta[i] * x[i];
      const p = sigmoid(z);
      const w = e.y ? posWeight : 1;
      const r = w * (p - e.y);
      const s = w * p * (1 - p);
      for (let i = 0; i < d; i++) {
        g[i] += r * x[i];
        for (let j = 0; j < d; j++) H[i][j] += s * x[i] * x[j];
      }
    }
    for (let i = 0; i < d - 1; i++) {
      g[i] += l2 * data.length * beta[i];
      H[i][i] += l2 * data.length;
    }
    const step = solve(H, g);
    let moved = 0;
    for (let i = 0; i < d; i++) {
      beta[i] -= step[i];
      moved = Math.max(moved, Math.abs(step[i]));
    }
    if (moved < 1e-6) break;
  }
  return { bias: round(beta[d - 1]), w: beta.slice(0, d - 1).map(round) };
}

/** Gaussian elimination with partial pivoting. */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const div = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / div;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / (row[i] || 1e-12));
}

const round = (v: number) => Math.round(v * 1000) / 1000;

const trainSet: Example[] = [];
for (let i = 0; i < TRAIN_TRACES; i++) trainSet.push(...examples(syntheticScenario(i), 1000 + i, HORIZON));
const positives = trainSet.filter((e) => e.y === 1).length;
console.log(`Training on ${trainSet.length} probe samples from ${TRAIN_TRACES} synthetic traces (${positives} pre-drop).`);

const fitted = train(trainSet);

// ---- tune the alert thresholds on a separate synthetic validation set (not the named scenarios)
const validation = Array.from({ length: 80 }, (_, i) => syntheticScenario(10_000 + i));
const noisyCalm: Scenario[] = [
  [80, 20, 0],
  [200, 60, 0.02],
  [300, 100, 0.03],
  [120, 50, 0.01],
].map(([rtt, jitter, loss], i) => ({
  id: `calm-${i}`,
  name: 'calm',
  description: '',
  duration: 600,
  points: [
    { t: 0, rtt, kbps: 3000, loss, jitter },
    { t: 600, rtt, kbps: 3000, loss, jitter },
  ],
}));
let best = { score: -Infinity, amber: 0.35, red: 0.7, recall: 0, falseAlertShare: 0 };
for (let amber = 0.15; amber <= 0.8001; amber += 0.025) {
  const red = Math.min(0.92, amber + 0.25);
  const m: ModelWeights = { ...fitted, amber, red };
  const leads: number[] = [];
  let falseSec = 0;
  let healthySec = 0;
  const add = (r: ReturnType<typeof evaluate>) => {
    leads.push(...r.leads);
    falseSec += r.falseAlertSec;
    healthySec += r.healthySec;
  };
  for (const [i, s] of validation.entries()) add(evaluate(s, 20_000 + i, m, HORIZON));
  for (const [i, s] of noisyCalm.entries()) for (let seed = 0; seed < 3; seed++) add(evaluate(s, 30_000 + i * 10 + seed, m, HORIZON));
  const recall = leads.filter((l) => l >= 3).length / Math.max(1, leads.length);
  const falseAlertShare = falseSec / Math.max(1, healthySec);
  // A missed warning costs more than an unneeded prefetch, but warning on a
  // healthy link wastes data and battery: penalise the share of healthy time spent warning.
  const score = recall - 4 * falseAlertShare;
  if (score > best.score) best = { score, amber: round(amber), red: round(red), recall, falseAlertShare };
}
console.log('threshold tuning (validation):', best);
const model: ModelWeights = { ...fitted, amber: best.amber, red: best.red };
console.log('weights', model);

// ---- held-out evaluation on the named scenarios
let alerts = 0;
let trueAlerts = 0;
let samples = 0;
const allLeads: number[] = [];
const perScenario: Array<{ id: string; recall: number; medianLeadSec: number }> = [];
for (const s of SCENARIOS) {
  const leads: number[] = [];
  for (let seed = 0; seed < EVAL_SEEDS; seed++) {
    const r = evaluate(s, 50_000 + seed, model, HORIZON);
    alerts += r.alerts;
    trueAlerts += r.trueAlerts;
    samples += r.samples;
    leads.push(...r.leads);
  }
  allLeads.push(...leads);
  const warned = leads.filter((l) => l >= 3);
  perScenario.push({ id: s.id, recall: warned.length / leads.length, medianLeadSec: median(warned) ?? 0 });
}
const warned = allLeads.filter((l) => l >= 3);
const heldOut = {
  precision: alerts ? trueAlerts / alerts : 0,
  recall: warned.length / allLeads.length,
  medianLeadSec: median(warned) ?? 0,
  horizonSec: HORIZON,
  samples,
};
console.log('held-out', heldOut);
console.table(perScenario);

await writeFile(
  'src/sdk/weights.ts',
  `// Generated by \`npm run train\` (bench/train.ts). Logistic regression over FEATURE_NAMES in model.ts.\nexport const WEIGHTS: { bias: number; w: number[]; amber?: number; red?: number } = ${JSON.stringify(model, null, 2)};\n`,
);
await mkdir('bench/results', { recursive: true });
await writeFile(
  'bench/results/model.json',
  JSON.stringify(
    {
      trainedOn: `${trainSet.length} probe samples from ${TRAIN_TRACES} procedurally generated traces`,
      features: FEATURE_NAMES,
      weights: model.w,
      bias: model.bias,
      thresholds: { amber: model.amber, red: model.red },
      validation: { recall: best.recall, falseAlertShareOfHealthyTime: best.falseAlertShare },
      heldOut,
      perScenario,
    },
    null,
    2,
  ),
);
console.log('Wrote src/sdk/weights.ts and bench/results/model.json');
