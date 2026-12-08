/**
 * Turn a recording from the /record page into a scenario the emulator can replay.
 *
 *   npm run import-trace -- ~/Downloads/webpulse-trace-....json --name "Delhi Metro, Blue Line"
 *   npm run import-trace -- trace.json --name "Office lift" --from 30 --to 110
 *
 * Options: --name (required), --from / --to (seconds, to cut out the interesting part),
 * --description, --id. The scenario is added to src/shared/recorded.ts (replacing one
 * with the same id) and the raw recording is copied to bench/traces/<id>.raw.json.
 *
 * What is measured vs derived: latency and lost probes are measured on the phone.
 * Bandwidth is not measured; it is estimated from latency, and the scenario says so.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import type { RoutePoint, Scenario, TracePoint } from '../src/shared/scenarios.ts';

interface Sample {
  /** seconds since the recording started */
  t: number;
  /** round-trip time in ms; null when the probe failed or timed out */
  rtt: number | null;
  lat?: number;
  lon?: number;
}

interface TraceFile {
  format: 'webpulse-trace';
  version: 1;
  startedAt: string;
  probe: string;
  intervalMs: number;
  timeoutMs: number;
  samples: Sample[];
}

/** Two failed probes in a row = no network (the same rule the SDK uses for "offline"). */
const DOWN_AFTER = 2;
/** A pause longer than this means the phone stopped the page (screen off), not a network fact. */
const MAX_GAP_S = 4;

function args(argv: string[]): { file: string; opts: Record<string, string> } {
  const opts: Record<string, string> = {};
  let file = '';
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      opts[a.slice(2)] = argv[i + 1] ?? '';
      i++;
    } else if (!file) file = a;
  }
  return { file, opts };
}

function fail(msg: string): never {
  console.error(`import-trace: ${msg}`);
  process.exit(1);
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};
const stddev = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
};
const round = (n: number, d = 0) => Math.round(n * 10 ** d) / 10 ** d;
/** Bandwidth is not measured; a rough estimate from latency so the emulator has a value. */
const estimateKbps = (rtt: number) => Math.round(Math.min(8000, Math.max(100, 400_000 / Math.max(rtt, 1))));
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);

export function convert(trace: TraceFile, from = 0, to = Infinity): { points: TracePoint[]; route: RoutePoint[]; duration: number; outages: number; gaps: number } {
  const samples = trace.samples
    .filter((s) => s.t >= from && s.t <= to)
    .map((s) => ({ ...s, t: s.t - from }))
    .sort((a, b) => a.t - b.t);
  if (samples.length < 20) fail(`only ${samples.length} samples in that range; record at least 20 seconds.`);

  const points: TracePoint[] = [];
  let outages = 0;
  let gaps = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (i > 0 && s.t - samples[i - 1].t > MAX_GAP_S) gaps++;
    if (s.rtt === null) {
      // Count the run of failures starting here.
      let j = i;
      while (j < samples.length && samples[j].rtt === null) j++;
      if (j - i >= DOWN_AFTER) {
        points.push({ t: round(s.t, 1), rtt: 9999, kbps: 0, loss: 1, jitter: 0, down: true });
        outages++;
        i = j - 1;
        continue;
      }
      // A single lost probe: counted as loss by the window below.
      continue;
    }
    const win = samples.filter((x) => x.t > s.t - 5 && x.t <= s.t);
    const ok = win.filter((x) => x.rtt !== null).map((x) => x.rtt as number);
    const near = samples.filter((x) => x.rtt !== null && Math.abs(x.t - s.t) <= 2).map((x) => x.rtt as number);
    const rtt = Math.round(median(near.length ? near : [s.rtt]));
    points.push({
      t: round(s.t, 1),
      rtt,
      kbps: estimateKbps(rtt),
      loss: round(win.length ? (win.length - ok.length) / win.length : 0, 2),
      jitter: Math.round(stddev(ok)),
    });
  }
  if (!points.length) fail('no usable samples.');
  // The emulator expects the trace to start at t = 0.
  if (points[0].t > 0) points.unshift({ ...points[0], t: 0 });
  const duration = Math.max(20, Math.ceil(samples[samples.length - 1].t));

  const route: RoutePoint[] = [];
  for (const s of samples) {
    if (s.lat === undefined || s.lon === undefined) continue;
    if (route.length && s.t - route[route.length - 1].t < 5) continue;
    route.push({ t: round(s.t, 1), lat: round(s.lat, 6), lon: round(s.lon, 6) });
  }
  return { points, route: route.length >= 2 ? route : [], duration, outages, gaps };
}

async function main(): Promise<void> {
  const { file, opts } = args(process.argv.slice(2));
  if (!file || !opts.name) fail('usage: npm run import-trace -- <trace.json> --name "Where it was recorded" [--from s] [--to s] [--description text] [--id id]');
  let trace: TraceFile;
  try {
    trace = JSON.parse(await readFile(file, 'utf8')) as TraceFile;
  } catch (e) {
    fail(`cannot read ${file}: ${(e as Error).message}`);
  }
  if (trace.format !== 'webpulse-trace' || !Array.isArray(trace.samples)) fail(`${file} is not a WebPulse recording (made with the /record page).`);

  const from = opts.from ? Number(opts.from) : 0;
  const to = opts.to ? Number(opts.to) : Infinity;
  if (!Number.isFinite(from) || (opts.to && !Number.isFinite(to)) || to <= from) fail('--from and --to must be numbers of seconds, with --to after --from.');

  const { points, route, duration, outages, gaps } = convert(trace, from, to);
  const id = `rec-${slug(opts.id || opts.name)}`;
  const day = trace.startedAt.slice(0, 10);
  const scenario: Scenario = {
    id,
    name: `Recorded: ${opts.name}`,
    description: opts.description || `Recorded on a real phone on ${day}: ${duration} s, ${outages} network drop${outages === 1 ? '' : 's'}.`,
    duration,
    points,
    ...(route.length ? { route } : {}),
    recorded: { on: day, probe: trace.probe, bandwidth: 'estimated from latency' },
  };

  const { RECORDED } = await import('../src/shared/recorded.ts');
  const list = [...RECORDED.filter((s) => s.id !== id), scenario];
  const header = (await readFile('src/shared/recorded.ts', 'utf8')).split('export const RECORDED')[0];
  await writeFile('src/shared/recorded.ts', `${header}export const RECORDED: Scenario[] = ${JSON.stringify(list, null, 2)};\n`);
  await mkdir('bench/traces', { recursive: true });
  await writeFile(`bench/traces/${id}.raw.json`, JSON.stringify(trace, null, 2));

  console.log(`Added "${scenario.name}" (${id}): ${duration} s, ${points.length} points, ${outages} drop${outages === 1 ? '' : 's'}${route.length ? `, ${route.length} GPS points` : ''}.`);
  if (gaps) console.log(`Warning: ${gaps} pause${gaps === 1 ? '' : 's'} longer than ${MAX_GAP_S} s (the screen probably turned off). Those stretches are interpolated, not measured.`);
  if (!outages) console.log('Note: this recording has no network drop, so there is nothing to predict in it.');
  console.log('Next: npm run build, then pick it on /compare. To test the model on it: npm run train. To benchmark it: BENCH_SCENARIOS=' + id + ' npm run bench');
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
