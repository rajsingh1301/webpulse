/**
 * End-to-end benchmark: runs the same scripted rider in three builds of the
 * app (standard, offline-first, WebPulse) in headless Chromium, against the
 * real server with each network scenario emulated, and records what the
 * rider experienced and what the server actually received.
 *
 *   npm run build && npm run bench            # 1 run per scenario
 *   BENCH_RUNS=3 npm run bench                # average of 3
 *
 * Writes bench/results/latest.json and bench/results/latest.md
 */
import { chromium, type Browser, type Page } from 'playwright';
import type { AddressInfo } from 'node:net';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { cpus } from 'node:os';
import { createAppServer } from '../server/index.ts';
import { getScenario, outages, type Scenario } from '../src/shared/scenarios.ts';
import { leadTimeSec, median } from '../src/shared/metrics.ts';
import type { BenchMode, BenchResults, ModeResult, ScenarioResult } from '../src/shared/bench-types.ts';
import type { Truth } from '../src/shared/types.ts';
import type { Metrics } from '../src/app/rider.ts';

const RUNS = Number(process.env.BENCH_RUNS ?? 1);
const SCENARIO_IDS = (process.env.BENCH_SCENARIOS ?? 'metro-tunnel,rural-4g,wifi-handoff,elevator,crowded-market').split(',');
const COMMUTE_DAYS = Number(process.env.BENCH_DAYS ?? 4);
const MODES: BenchMode[] = ['baseline', 'reactive', 'predictive'];

interface Snapshot {
  metrics: Metrics;
  outbox: number;
  transitions: Array<{ t: number; from: string; to: string }>;
}

const server = createAppServer();
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const browser: Browser = await chromium.launch();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: 'POST', body: JSON.stringify(body) });

async function openApp(mode: BenchMode, session: string, page?: Page): Promise<Page> {
  let p = page;
  if (!p) {
    p = await (await browser.newContext({ viewport: { width: 400, height: 800 } })).newPage();
    p.on('pageerror', (e) => console.error(`[${mode}] page error:`, e.message));
  }
  await p.goto(`${base}/app?embed=1&mode=${mode}&session=${session}`);
  await p.waitForFunction(() => window.__wp && window.__wp.app.orders.length > 0, null, { timeout: 20_000 });
  return p;
}

async function settle(pages: Page[]): Promise<void> {
  const until = Date.now() + 15_000;
  while (Date.now() < until) {
    const pending = await Promise.all(pages.map((p) => p.evaluate(() => window.__wp.snapshot().outbox)));
    if (pending.every((n) => n === 0)) break;
    await sleep(500);
  }
  await sleep(1500);
}

function toResult(s: Scenario, snap: Snapshot, truth: Truth, startAt: number, mode: BenchMode): ModeResult {
  const got = new Set(truth.actions);
  const first = outages(s)[0];
  const syncs = snap.metrics.acks.filter((a) => a.ackAt !== null).map((a) => (a.ackAt as number) - a.at);
  return {
    ordersCompleted: snap.metrics.ordersCompleted,
    errorsShown: snap.metrics.errorsShown,
    blockedMs: Math.round(snap.metrics.blockedMs),
    lostActions: snap.metrics.actionIds.filter((id) => !got.has(id)).length,
    duplicatePayments: truth.duplicatePayments,
    bytesUp: truth.bytesIn,
    medianSyncMs: median(syncs),
    leadSec: mode === 'predictive' && first ? leadTimeSec(snap.transitions, startAt + first.start * 1000) : null,
  };
}

async function runScenario(s: Scenario, run: number): Promise<Record<BenchMode, ModeResult>> {
  const tag = `b${Date.now().toString(36)}${run}`;
  const sessions = Object.fromEntries(MODES.map((m) => [m, `${tag}-${m}`])) as Record<BenchMode, string>;
  // Put the link into the scenario's starting state before the apps load, so their baseline is the real one.
  await post('/lab/start', { sessions: Object.values(sessions), scenario: s.id, delayMs: 3_600_000 });
  const pages = await Promise.all(MODES.map((m) => openApp(m, sessions[m])));
  await sleep(4000); // let probes establish a healthy baseline
  const { startAt } = (await (await post('/lab/start', { sessions: Object.values(sessions), scenario: s.id, delayMs: 2000 })).json()) as { startAt: number };
  await Promise.all(pages.map((p) => p.evaluate(([id, at]) => void window.__wp.run(id as string, at as number, true), [s.id, startAt])));
  await sleep(startAt + s.duration * 1000 - Date.now());
  await settle(pages);
  const out = {} as Record<BenchMode, ModeResult>;
  for (const [i, m] of MODES.entries()) {
    const snap = (await pages[i].evaluate(() => {
      window.__wp.stop();
      return window.__wp.snapshot();
    })) as Snapshot;
    const truth = (await (await fetch(`${base}/lab/truth?s=${sessions[m]}`)).json()) as Truth;
    out[m] = toResult(s, snap, truth, startAt, m);
  }
  await post('/lab/stop', { sessions: Object.values(sessions) });
  await Promise.all(pages.map((p) => p.context().close()));
  return out;
}

function average(runs: Array<Record<BenchMode, ModeResult>>): Record<BenchMode, ModeResult> {
  const out = {} as Record<BenchMode, ModeResult>;
  for (const m of MODES) {
    const rs = runs.map((r) => r[m]);
    const avg = (k: keyof ModeResult) => {
      const vals = rs.map((r) => r[k]).filter((v): v is number => typeof v === 'number');
      return vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null;
    };
    out[m] = {
      ordersCompleted: avg('ordersCompleted') ?? 0,
      errorsShown: avg('errorsShown') ?? 0,
      blockedMs: avg('blockedMs') ?? 0,
      lostActions: avg('lostActions') ?? 0,
      duplicatePayments: avg('duplicatePayments') ?? 0,
      bytesUp: avg('bytesUp') ?? 0,
      medianSyncMs: avg('medianSyncMs'),
      leadSec: avg('leadSec'),
    };
  }
  return out;
}

async function commute(): Promise<Array<{ day: number; leadSec: number }>> {
  const s = getScenario('commute') as Scenario;
  const ctx = await browser.newContext({ viewport: { width: 400, height: 800 } });
  const page = await ctx.newPage();
  const days: Array<{ day: number; leadSec: number }> = [];
  for (let day = 1; day <= COMMUTE_DAYS; day++) {
    const session = `c${Date.now().toString(36)}-${day}`;
    await post('/lab/start', { sessions: [session], scenario: s.id, delayMs: 3_600_000 });
    await openApp('predictive', session, page);
    await sleep(4000);
    const { startAt } = (await (await post('/lab/start', { sessions: [session], scenario: s.id, delayMs: 1500 })).json()) as { startAt: number };
    await page.evaluate(([id, at]) => void window.__wp.run(id as string, at as number, false), [s.id, startAt]);
    const first = outages(s)[0];
    await sleep(startAt + (first.end + 3) * 1000 - Date.now());
    const snap = (await page.evaluate(() => window.__wp.snapshot())) as Snapshot;
    const lead = leadTimeSec(snap.transitions, startAt + first.start * 1000);
    days.push({ day, leadSec: Math.round(lead * 10) / 10 });
    console.log(`  commute day ${day}: warned ${lead.toFixed(1)} s ahead`);
    await post('/lab/stop', { sessions: [session] });
  }
  await ctx.close();
  return days;
}

// ------------------------------------------------------------------ main

const scenarios: ScenarioResult[] = [];
for (const id of SCENARIO_IDS) {
  const s = getScenario(id);
  if (!s) throw new Error(`unknown scenario ${id}`);
  const runs: Array<Record<BenchMode, ModeResult>> = [];
  for (let r = 0; r < RUNS; r++) {
    console.log(`▶ ${s.name} (run ${r + 1}/${RUNS})`);
    const res = await runScenario(s, r);
    for (const m of MODES) console.log(`  ${m.padEnd(10)} ${JSON.stringify(res[m])}`);
    runs.push(res);
  }
  scenarios.push({ id: s.id, name: s.name, runs: RUNS, modes: average(runs) });
}

console.log('▶ Daily metro commute (Dead-Zone Memory)');
const commuteDays = COMMUTE_DAYS > 0 ? await commute() : [];

let predictor: BenchResults['predictor'] = null;
try {
  const m = JSON.parse(await readFile('bench/results/model.json', 'utf8'));
  predictor = { trainedOn: m.trainedOn, heldOut: m.heldOut, features: m.features, weights: m.weights, bias: m.bias };
} catch {
  console.warn('No bench/results/model.json; run `npm run train` first.');
}

const results: BenchResults = {
  generatedAt: new Date().toISOString(),
  environment: `Headless Chromium ${browser.version()} · Node ${process.version} · ${cpus().length} CPU · emulated network`,
  scenarios,
  commute: commuteDays,
  predictor,
};

await mkdir('bench/results', { recursive: true });
await writeFile('bench/results/latest.json', JSON.stringify(results, null, 2));
await writeFile('bench/results/latest.md', markdown(results));
console.log('Wrote bench/results/latest.json and latest.md');
await browser.close();
server.close();

function markdown(r: BenchResults): string {
  const fmt = (v: number | null, unit = '') => (v === null ? '–' : `${v}${unit}`);
  const lines = [`# WebPulse benchmark results`, '', `${r.environment}. Generated ${r.generatedAt}.`, ''];
  for (const s of r.scenarios) {
    lines.push(`## ${s.name}`, '', '| Metric | Standard | Offline-first | WebPulse |', '|---|---:|---:|---:|');
    const row = (label: string, k: keyof ModeResult, unit = '') =>
      lines.push(`| ${label} | ${fmt(s.modes.baseline[k] as number | null, unit)} | ${fmt(s.modes.reactive[k] as number | null, unit)} | ${fmt(s.modes.predictive[k] as number | null, unit)} |`);
    row('Orders completed', 'ordersCompleted');
    row('Errors shown to rider', 'errorsShown');
    row('Time stuck on spinners (ms)', 'blockedMs');
    row('Lost actions', 'lostActions');
    row('Duplicate payments', 'duplicatePayments');
    row('Bytes uploaded', 'bytesUp');
    row('Median action→server (ms)', 'medianSyncMs');
    lines.push('', `WebPulse warning before first drop: **${fmt(s.modes.predictive.leadSec, ' s')}**`, '');
  }
  if (r.commute.length) {
    lines.push('## Dead-Zone Memory (daily commute)', '', '| Day | Warning before tunnel |', '|---|---:|');
    for (const d of r.commute) lines.push(`| ${d.day} | ${d.leadSec} s |`);
    lines.push('');
  }
  return lines.join('\n');
}
