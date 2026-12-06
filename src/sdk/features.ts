import type { Features, NetSample } from './types.ts';

/** RTT value used for a timed-out sample when computing trends. */
export const TIMEOUT_RTT = 2500;

const WINDOW_MS = 60_000;

/**
 * Turns a stream of RTT samples into the features the risk model uses.
 * Pure and deterministic: time always comes from the samples.
 */
export class FeatureTracker {
  private samples: NetSample[] = [];
  private fast = NaN;
  private slow = NaN;
  private consecutive = 0;
  private lastRaw: number[] = [];
  private filtered: Array<{ t: number; v: number }> = [];

  push(s: NetSample): void {
    this.samples.push(s);
    const cutoff = s.t - WINDOW_MS;
    while (this.samples.length && this.samples[0].t < cutoff) this.samples.shift();
    const raw = s.rtt === null ? TIMEOUT_RTT : Math.min(s.rtt, TIMEOUT_RTT);
    // Median-of-3 filter: one lost or slow probe on a noisy link is not a trend;
    // two in a row are.
    this.lastRaw.push(raw);
    if (this.lastRaw.length > 3) this.lastRaw.shift();
    const v = median3(this.lastRaw);
    this.filtered.push({ t: s.t, v });
    if (this.filtered.length > 8) this.filtered.shift();
    this.fast = Number.isNaN(this.fast) ? v : this.fast + 0.5 * (v - this.fast);
    this.slow = Number.isNaN(this.slow) ? v : this.slow + 0.1 * (v - this.slow);
    this.consecutive = s.rtt === null ? this.consecutive + 1 : 0;
  }

  get size(): number {
    return this.samples.length;
  }

  get consecutiveTimeouts(): number {
    return this.consecutive;
  }

  reset(): void {
    this.samples = [];
    this.fast = NaN;
    this.slow = NaN;
    this.consecutive = 0;
    this.lastRaw = [];
    this.filtered = [];
  }

  features(): Features {
    const ss = this.samples;
    const ok = ss.filter((s) => s.rtt !== null).map((s) => s.rtt as number);
    const baseline = Math.max(20, ok.length >= 3 ? percentile(ok, 0.2) : Number.isNaN(this.slow) ? 100 : this.slow);

    const slope = this.filtered.length >= 3 ? regressionSlope(this.filtered) : 0;

    // Jitter on the filtered series, so one slow probe does not look like instability.
    let jitter = 0;
    const fv = this.filtered;
    if (fv.length >= 2) {
      let sum = 0;
      for (let i = 1; i < fv.length; i++) sum += Math.abs(fv[i].v - fv[i - 1].v);
      jitter = sum / (fv.length - 1);
    }

    const last10 = ss.slice(-10);
    const loss = last10.length ? last10.filter((s) => s.rtt === null).length / last10.length : 0;

    return {
      rttFast: Number.isNaN(this.fast) ? baseline : this.fast,
      rttSlow: Number.isNaN(this.slow) ? baseline : this.slow,
      baseline,
      slope,
      jitter,
      loss,
      consecutiveTimeouts: this.consecutive,
      samples: ss.length,
    };
  }
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))));
  return sorted[idx];
}

function median3(v: number[]): number {
  if (v.length < 3) return v[v.length - 1];
  const [a, b, c] = v;
  return Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
}

/** Least-squares slope of (filtered) RTT over time, in ms per second. */
function regressionSlope(ss: Array<{ t: number; v: number }>): number {
  const n = ss.length;
  const t0 = ss[0].t;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (const s of ss) {
    const x = (s.t - t0) / 1000;
    const y = s.v;
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const den = n * sxx - sx * sx;
  if (den <= 1e-9) return 0;
  return (n * sxy - sx * sy) / den;
}
