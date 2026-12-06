/**
 * Offline probe simulator: replays a scenario as the sequence of heartbeat
 * results the SDK would see, without a browser. Used to train and evaluate
 * the risk model quickly and reproducibly.
 */
import { outages, rng, stateAt, type Scenario, type TracePoint } from '../src/shared/scenarios.ts';
import { FeatureTracker } from '../src/sdk/features.ts';
import { Forecaster } from '../src/sdk/forecaster.ts';
import { vectorize, type ModelWeights } from '../src/sdk/model.ts';
import type { Level } from '../src/sdk/types.ts';

const PROBE_TIMEOUT = 2500;

/** One heartbeat sent at time t (seconds): RTT in ms or null on timeout. */
export function probe(s: Scenario, t: number, rand: () => number): number | null {
  const st = stateAt(s, t);
  if (st.down) return null;
  let rtt = st.rtt + (rand() * 2 - 1) * st.jitter * 0.5 + gauss(rand) * st.rtt * 0.08;
  if (rand() < st.loss) rtt += 1000 + rand() * 1500;
  rtt = Math.max(5, rtt);
  // The reply must come back before the timeout and before the link dies.
  const back = stateAt(s, t + rtt / 1000);
  if (back.down || rtt > PROBE_TIMEOUT) return null;
  return rtt;
}

function gauss(rand: () => number): number {
  const u = Math.max(1e-9, rand());
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export interface Example {
  x: number[];
  y: 0 | 1;
}

/** Training examples: features at each probe, labelled 1 if an outage starts within `horizon` seconds. */
export function examples(s: Scenario, seed: number, horizon: number): Example[] {
  const rand = rng(seed);
  const tracker = new FeatureTracker();
  const outs = outages(s);
  const out: Example[] = [];
  let t = rand() * 2;
  while (t < s.duration) {
    const rtt = probe(s, t, rand);
    tracker.push({ t: t * 1000, rtt, source: 'probe' });
    const inOutage = outs.some((o) => t >= o.start && t < o.end);
    if (!inOutage && tracker.size >= 3) {
      const soon = outs.some((o) => o.start > t && o.start - t <= horizon);
      out.push({ x: vectorize(tracker.features()), y: soon ? 1 : 0 });
    }
    // The SDK probes every 2 s when healthy and every 1 s otherwise; mix both.
    t += rand() < 0.5 ? 1 : 2;
  }
  return out;
}

export interface EvalResult {
  /** per outage: seconds of warning (0 = none) */
  leads: number[];
  alerts: number;
  trueAlerts: number;
  samples: number;
  /** seconds spent warning (amber/red) with no drop coming within the horizon */
  falseAlertSec: number;
  /** seconds of healthy link (not in, and not within the horizon of, an outage) */
  healthySec: number;
}

/** Run the full Forecaster (with hysteresis and real probe cadence) over a scenario. */
export function evaluate(s: Scenario, seed: number, weights: ModelWeights | undefined, horizon: number): EvalResult {
  const rand = rng(seed);
  const fc = new Forecaster({ predictive: true, weights });
  const outs = outages(s);
  let level: Level = 'green';
  const warnStarts: number[] = [];
  const transitions: Array<{ t: number; from: Level; to: Level }> = [];
  let t = rand() * 2;
  let samples = 0;
  let falseAlertSec = 0;
  let healthySec = 0;
  while (t < s.duration) {
    const f = fc.pushSample({ t: t * 1000, rtt: probe(s, t, rand), source: 'probe' });
    samples++;
    if (f.level !== level) {
      transitions.push({ t, from: level, to: f.level });
      if (level === 'green' && (f.level === 'amber' || f.level === 'red')) warnStarts.push(t);
      level = f.level;
    }
    const step = level === 'green' ? 2 : 1;
    const nearDrop = outs.some((o) => t >= o.start - horizon - 5 && t < o.end + 5);
    if (!nearDrop) {
      healthySec += step;
      if (level === 'amber' || level === 'red') falseAlertSec += step;
    }
    t += step;
  }
  const leads = outs.map((o) => {
    let warnAt: number | null = null;
    for (const tr of transitions) {
      if (tr.t > o.start) break;
      if (tr.to === 'green') warnAt = null;
      if (tr.from === 'green' && tr.to !== 'green') warnAt = tr.t;
    }
    return warnAt === null ? 0 : o.start - warnAt;
  });
  const trueAlerts = warnStarts.filter((w) => outs.some((o) => o.start >= w && o.start - w <= horizon + 5)).length;
  return { leads, alerts: warnStarts.length, trueAlerts, samples, falseAlertSec, healthySec };
}

/** Procedurally generated traces for training (the named scenarios are kept for evaluation). */
export function syntheticScenario(seed: number): Scenario {
  const rand = rng(seed * 7919 + 13);
  const base = 25 + rand() * 230;
  const kbps = 1500 + rand() * 15000;
  const jitter = base * (0.1 + rand() * 0.5);
  const loss0 = rand() < 0.5 ? rand() * 0.04 : 0;
  const good = (t: number): TracePoint => ({ t, rtt: base, kbps, loss: loss0, jitter });
  const points: TracePoint[] = [good(0)];
  let t = 10 + rand() * 15;
  const duration = 300;
  while (t < duration - 30) {
    const kind = rand();
    if (kind < 0.6) {
      // Fading drop: 0-22 s of degradation, then an outage.
      const fade = rand() < 0.2 ? 0 : 2 + rand() * 20;
      const peak = 400 + rand() * 1600;
      points.push(good(t));
      if (fade > 0) {
        points.push({ t: t + fade * 0.6, rtt: base + (peak - base) * 0.35, kbps: kbps * 0.4, loss: 0.03 + rand() * 0.05, jitter: jitter * 2 });
        points.push({ t: t + fade - 0.01, rtt: peak, kbps: kbps * 0.08, loss: 0.1 + rand() * 0.2, jitter: jitter * 4 });
      }
      const outLen = 4 + rand() * 22;
      points.push({ t: t + fade, rtt: 9999, kbps: 0, loss: 1, jitter: 0, down: true });
      points.push({ t: t + fade + outLen, rtt: base * 2.5, kbps: kbps * 0.3, loss: 0.04, jitter: jitter * 2 });
      t = t + fade + outLen + 4;
      points.push(good(t));
    } else {
      // False alarm: the link wobbles and recovers.
      const len = 3 + rand() * 10;
      const peak = base * (2 + rand() * 5);
      points.push(good(t));
      points.push({ t: t + len / 2, rtt: peak, kbps: kbps * 0.3, loss: rand() * 0.08, jitter: jitter * 3 });
      t = t + len;
      points.push(good(t));
    }
    // Real links are healthy most of the time.
    t += 20 + rand() * 60;
  }
  points.push(good(duration));
  points.sort((a, b) => a.t - b.t);
  return { id: `synthetic-${seed}`, name: `Synthetic ${seed}`, description: '', duration, points };
}
