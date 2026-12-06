import { FeatureTracker, TIMEOUT_RTT } from './features.ts';
import { trendRisk, type ModelWeights } from './model.ts';
import { WEIGHTS } from './weights.ts';
import type { DeadZoneMemory } from './deadzones.ts';
import type { Forecast, GeoFix, Level, NetSample } from './types.ts';

export const AMBER = WEIGHTS.amber ?? 0.35;
export const RED = WEIGHTS.red ?? 0.7;
/** How long risk must stay low before the level is allowed to step down. */
const STEP_DOWN_MS = 6000;
const OFFLINE_AFTER_TIMEOUTS = 2;
const MEMORY_WARN = 0.35;
const MEMORY_IMMINENT = 0.7;

const RANK: Record<Level, number> = { green: 0, amber: 1, red: 2, offline: 3 };

export interface ForecasterOptions {
  /** 'reactive' ignores risk and only reports offline after failures. */
  predictive: boolean;
  memory?: DeadZoneMemory | null;
  /** override the trained model (used by the trainer and tests) */
  weights?: ModelWeights;
}

/**
 * Combines the trend model and Dead-Zone Memory into one forecast with a
 * stable (hysteresis-protected) level. Pure: the caller supplies time.
 */
export class Forecaster {
  readonly tracker = new FeatureTracker();
  private level: Level = 'green';
  private lowerSince: number | null = null;
  private lastFix: GeoFix | null = null;
  private opts: ForecasterOptions;
  private amber: number;
  private red: number;

  constructor(opts: ForecasterOptions) {
    this.opts = opts;
    this.amber = opts.weights?.amber ?? AMBER;
    this.red = opts.weights?.red ?? RED;
  }

  get currentLevel(): Level {
    return this.level;
  }

  pushSample(s: NetSample): Forecast {
    this.tracker.push(s);
    return this.evaluate(s.t);
  }

  private fixes: GeoFix[] = [];

  pushFix(fix: GeoFix): void {
    this.lastFix = fix;
    this.fixes.push(fix);
    while (this.fixes.length && this.fixes[0].t < fix.t - 60_000) this.fixes.shift();
    this.opts.memory?.observe(fix);
  }

  get position(): GeoFix | null {
    return this.lastFix;
  }

  /** Where the device was at time `t` (closest recorded fix). */
  positionAt(t: number): GeoFix | null {
    let best: GeoFix | null = null;
    for (const f of this.fixes) if (!best || Math.abs(f.t - t) < Math.abs(best.t - t)) best = f;
    return best;
  }

  evaluate(now: number): Forecast {
    const f = this.tracker.features();
    const reasons: string[] = [];
    const offline = this.tracker.consecutiveTimeouts >= OFFLINE_AFTER_TIMEOUTS;

    let tRisk = 0;
    let mRisk = 0;
    let etaSec: number | null = null;
    let memEta: number | null = null;

    if (this.opts.predictive) {
      tRisk = trendRisk(f, this.opts.weights);
      const fix = this.lastFix;
      if (fix && this.opts.memory && now - fix.t < 10_000) {
        const hit = this.opts.memory.predict(fix);
        if (hit) {
          mRisk = this.calibrateMemory(hit.risk);
          memEta = hit.etaSec;
        }
      }
    }
    // Either signal alone is enough to act on.
    const risk = Math.max(tRisk, mRisk);

    if (this.opts.predictive) {
      if (f.rttFast > f.baseline * 2) reasons.push(`RTT ${(f.rttFast / f.baseline).toFixed(1)}x above normal`);
      if (f.slope > 40) reasons.push(`RTT rising ${Math.round(f.slope)} ms/s`);
      if (f.loss > 0) reasons.push(`${Math.round(f.loss * 10)} of last 10 probes lost`);
      if (f.jitter > f.baseline) reasons.push(`Jitter ${Math.round(f.jitter)} ms`);
      if (mRisk >= this.amber * 0.8) reasons.push(`Known dead zone ahead (in ~${memEta}s)`);

      if (risk >= this.amber) {
        const candidates: number[] = [];
        if (tRisk >= this.amber * 0.8) {
          // The model predicts a drop within its 15 s horizon, so a trend ETA never exceeds that,
          // and once risk is past the red threshold the drop is only seconds away.
          const maxEta = tRisk >= this.red ? 8 : 15;
          candidates.push(f.slope > 20 ? clamp((TIMEOUT_RTT - f.rttFast) / f.slope, 1, maxEta) : Math.min(10, maxEta));
        }
        if (memEta !== null && mRisk >= this.amber * 0.8) candidates.push(Math.max(1, memEta));
        etaSec = candidates.length ? Math.round(Math.min(...candidates)) : 10;
      }
    }

    let target: Level;
    if (offline) target = 'offline';
    else if (!this.opts.predictive) target = 'green';
    else if (risk >= this.red) target = 'red';
    else if (risk >= this.amber) target = 'amber';
    else target = 'green';

    if (offline) reasons.unshift(`${this.tracker.consecutiveTimeouts} probes in a row failed`);

    this.applyHysteresis(target, now);
    return {
      t: now,
      risk,
      trendRisk: tRisk,
      memoryRisk: mRisk,
      level: this.level,
      etaSec: this.level === 'green' || this.level === 'offline' ? null : etaSec,
      reasons,
      features: f,
    };
  }

  /**
   * Dead-Zone Memory scores live on their own scale (0.35 ≈ "warn", 0.7 ≈
   * "imminent"); map them onto this model's thresholds so both signals mean
   * the same thing.
   */
  private calibrateMemory(m: number): number {
    const a = this.amber;
    const r = this.red;
    if (m < MEMORY_WARN) return (m / MEMORY_WARN) * a * 0.95;
    if (m < MEMORY_IMMINENT) return a + ((m - MEMORY_WARN) / (MEMORY_IMMINENT - MEMORY_WARN)) * (r - a);
    return Math.min(1, r + ((m - MEMORY_IMMINENT) / (1 - MEMORY_IMMINENT)) * (1 - r));
  }

  private applyHysteresis(target: Level, now: number): void {
    if (RANK[target] >= RANK[this.level]) {
      this.level = target;
      this.lowerSince = null;
      return;
    }
    // Leaving offline happens as soon as the network answers again.
    if (this.level === 'offline') {
      this.level = target;
      this.lowerSince = null;
      return;
    }
    if (this.lowerSince === null) this.lowerSince = now;
    if (now - this.lowerSince >= STEP_DOWN_MS) {
      this.level = target;
      this.lowerSince = null;
    }
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
