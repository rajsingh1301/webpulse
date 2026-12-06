export type Level = 'green' | 'amber' | 'red' | 'offline';

export type Mode = 'predictive' | 'reactive';

/** One network observation. `rtt === null` means the request timed out or failed. */
export interface NetSample {
  t: number;
  rtt: number | null;
  source: 'probe' | 'fetch';
}

export interface GeoFix {
  t: number;
  lat: number;
  lon: number;
  /** metres per second, if known */
  speed: number | null;
  /** degrees clockwise from north, if known */
  heading: number | null;
}

export interface Features {
  /** fast EWMA of RTT, ms */
  rttFast: number;
  /** slow EWMA of RTT, ms */
  rttSlow: number;
  /** healthy-network reference RTT, ms */
  baseline: number;
  /** RTT trend over recent samples, ms per second */
  slope: number;
  /** mean absolute difference between consecutive RTTs, ms */
  jitter: number;
  /** share of recent samples that timed out (0..1) */
  loss: number;
  consecutiveTimeouts: number;
  samples: number;
}

export interface MemoryHit {
  risk: number;
  etaSec: number;
  cell: string;
}

export interface Forecast {
  t: number;
  /** probability-like score that the connection drops within the horizon (0..1) */
  risk: number;
  trendRisk: number;
  memoryRisk: number;
  level: Level;
  /** predicted seconds until the drop, when a drop is expected */
  etaSec: number | null;
  reasons: string[];
  features: Features;
}

export type Priority = 'critical' | 'normal' | 'background';

export interface LedgerEntry {
  t: number;
  kind: 'level' | 'flush' | 'prefetch' | 'compress' | 'media' | 'queue' | 'sync' | 'compute' | 'memory' | 'cache';
  text: string;
}
