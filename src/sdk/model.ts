import type { Features } from './types.ts';
import { WEIGHTS } from './weights.ts';

export const FEATURE_NAMES = [
  'log2(rtt / baseline)',
  'rtt slope',
  'jitter / baseline',
  'probe loss',
  'consecutive timeouts',
  'fast vs slow rtt gap',
] as const;

/** Normalised model inputs. Kept small and bounded so a linear model behaves well. */
export function vectorize(f: Features): number[] {
  const base = Math.max(f.baseline, 30);
  return [
    Math.log2(Math.max(f.rttFast / base, 1)),
    clamp(f.slope / 200, -2, 5),
    clamp(f.jitter / base, 0, 6),
    f.loss,
    Math.min(f.consecutiveTimeouts, 3) / 3,
    clamp((f.rttFast - f.rttSlow) / base, -3, 10) / 3,
  ];
}

export interface ModelWeights {
  bias: number;
  w: number[];
  /** risk at which the level becomes amber / red (tuned by the trainer) */
  amber?: number;
  red?: number;
}

/** Logistic model: probability that the connection drops within the forecast horizon. */
export function trendRisk(f: Features, m: ModelWeights = WEIGHTS): number {
  // Too little history to tell a trend from connection warm-up.
  if (f.samples < 6) return 0;
  const x = vectorize(f);
  let z = m.bias;
  for (let i = 0; i < x.length; i++) z += (m.w[i] ?? 0) * x[i];
  return sigmoid(z);
}

export function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-z));
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
