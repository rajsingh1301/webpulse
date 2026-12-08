/**
 * Network scenarios ("traces") shared by the server's chaos engine, the
 * benchmark runner, the model trainer and the Compare page.
 *
 * A scenario is a list of control points. Between two normal points the
 * network state is linearly interpolated. A point with `down: true` starts an
 * outage that lasts until the next point.
 */

import { RECORDED } from './recorded.ts';

export interface TracePoint {
  /** seconds from scenario start */
  t: number;
  /** round-trip time in ms */
  rtt: number;
  /** downstream bandwidth in kilobits per second */
  kbps: number;
  /** probability (0..1) that a packet is lost and must be retransmitted */
  loss: number;
  /** +/- random variation applied to rtt, ms */
  jitter: number;
  down?: boolean;
}

export interface RoutePoint {
  t: number;
  lat: number;
  lon: number;
}

export interface Scenario {
  id: string;
  name: string;
  description: string;
  duration: number;
  points: TracePoint[];
  route?: RoutePoint[];
  /** Set for traces recorded on a real phone (see the /record page and `npm run import-trace`). */
  recorded?: { on: string; probe: string; bandwidth: 'estimated from latency' };
}

export interface NetState {
  rtt: number;
  kbps: number;
  loss: number;
  jitter: number;
  down: boolean;
}

export interface Interval {
  start: number;
  end: number;
}

const good = (t: number, rtt = 60, kbps = 8000, jitter = 15): TracePoint => ({ t, rtt, kbps, loss: 0, jitter });
const down = (t: number): TracePoint => ({ t, rtt: 9999, kbps: 0, loss: 1, jitter: 0, down: true });

// Delhi, roughly along a metro line heading east at ~12 m/s.
const ROUTE_START = { lat: 28.6139, lon: 77.209 };
const metersToLon = (m: number, lat: number) => m / (111320 * Math.cos((lat * Math.PI) / 180));

const BUILT_IN: Scenario[] = [
  {
    id: 'metro-tunnel',
    name: 'Metro tunnel',
    description: 'Signal fades for ~15 s as the train approaches a tunnel, then 20 s of no network.',
    duration: 80,
    points: [
      good(0, 60, 8000),
      good(26, 70, 7000),
      { t: 32, rtt: 180, kbps: 3000, loss: 0.02, jitter: 40 },
      { t: 38, rtt: 550, kbps: 900, loss: 0.08, jitter: 120 },
      { t: 42, rtt: 1100, kbps: 250, loss: 0.2, jitter: 250 },
      down(44),
      { t: 64, rtt: 400, kbps: 1500, loss: 0.05, jitter: 100 },
      good(68, 80, 7000),
      good(80, 70, 7500),
    ],
  },
  {
    id: 'rural-4g',
    name: 'Rural 4G',
    description: 'Weak, noisy 4G with one fading drop and one sudden drop that gives no warning.',
    duration: 80,
    points: [
      { t: 0, rtt: 180, kbps: 2500, loss: 0.02, jitter: 60 },
      { t: 12, rtt: 220, kbps: 2200, loss: 0.02, jitter: 70 },
      { t: 18, rtt: 500, kbps: 800, loss: 0.08, jitter: 150 },
      { t: 24, rtt: 1200, kbps: 200, loss: 0.25, jitter: 300 },
      down(26),
      { t: 34, rtt: 400, kbps: 1200, loss: 0.05, jitter: 100 },
      { t: 38, rtt: 200, kbps: 2500, loss: 0.02, jitter: 60 },
      { t: 54, rtt: 210, kbps: 2400, loss: 0.02, jitter: 60 },
      down(54.01),
      { t: 60, rtt: 300, kbps: 1500, loss: 0.04, jitter: 90 },
      { t: 64, rtt: 190, kbps: 2500, loss: 0.02, jitter: 60 },
      { t: 80, rtt: 190, kbps: 2500, loss: 0.02, jitter: 60 },
    ],
  },
  {
    id: 'wifi-handoff',
    name: 'Leaving Wi-Fi',
    description: 'Walking out of office Wi-Fi: jitter and loss climb, a 6 s gap, then the phone switches to 4G.',
    duration: 80,
    points: [
      good(0, 25, 20000, 5),
      good(30, 30, 18000, 8),
      { t: 36, rtt: 120, kbps: 4000, loss: 0.05, jitter: 80 },
      { t: 41, rtt: 450, kbps: 600, loss: 0.18, jitter: 200 },
      down(44),
      { t: 50, rtt: 110, kbps: 6000, loss: 0.01, jitter: 30 },
      { t: 80, rtt: 110, kbps: 6000, loss: 0.01, jitter: 30 },
    ],
  },
  {
    id: 'elevator',
    name: 'Lift / basement',
    description: 'Only ~3 s of warning before the doors close, then 16 s of no network.',
    duration: 80,
    points: [
      good(0, 70, 6000),
      good(35, 80, 6000),
      { t: 38, rtt: 400, kbps: 800, loss: 0.1, jitter: 150 },
      down(40),
      { t: 56, rtt: 300, kbps: 2000, loss: 0.03, jitter: 80 },
      good(60, 70, 6000),
      good(80, 70, 6000),
    ],
  },
  {
    id: 'crowded-market',
    name: 'Crowded market',
    description: 'An overloaded tower: the link stays up but drops packets for a minute, with one 5 s blackout. Retries charge twice.',
    duration: 80,
    points: [
      { t: 0, rtt: 120, kbps: 4000, loss: 0.01, jitter: 30 },
      { t: 10, rtt: 350, kbps: 600, loss: 0.06, jitter: 150 },
      { t: 25, rtt: 600, kbps: 300, loss: 0.12, jitter: 250 },
      down(40),
      { t: 45, rtt: 500, kbps: 350, loss: 0.1, jitter: 200 },
      { t: 60, rtt: 300, kbps: 800, loss: 0.05, jitter: 120 },
      { t: 70, rtt: 150, kbps: 3000, loss: 0.02, jitter: 40 },
      { t: 80, rtt: 140, kbps: 3500, loss: 0.01, jitter: 30 },
    ],
  },
  {
    id: 'commute',
    name: 'Daily metro commute',
    description:
      'Same route every day. The tunnel entrance gives only ~3 s of warning, but WebPulse remembers where the network died yesterday.',
    duration: 80,
    points: [
      good(0, 70, 6000),
      good(36, 75, 6000),
      { t: 39, rtt: 350, kbps: 900, loss: 0.1, jitter: 150 },
      down(41),
      { t: 58, rtt: 250, kbps: 2000, loss: 0.03, jitter: 80 },
      good(62, 70, 6000),
      good(80, 70, 6000),
    ],
    route: [
      { t: 0, ...ROUTE_START },
      { t: 80, lat: ROUTE_START.lat, lon: ROUTE_START.lon + metersToLon(960, ROUTE_START.lat) },
    ],
  },
];

/** Built-in emulated situations, then any traces recorded on real phones. */
export const SCENARIOS: Scenario[] = [...BUILT_IN, ...RECORDED];

export function getScenario(id: string): Scenario | undefined {
  return SCENARIOS.find((s) => s.id === id);
}

/** Network state at time `t` (seconds from start). Outside the trace: last point. */
export function stateAt(s: Scenario, t: number): NetState {
  const pts = s.points;
  if (t <= pts[0].t) return toState(pts[0]);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (t >= a.t && t < b.t) {
      if (a.down) return toState(a);
      if (b.down) return toState(a);
      const k = (t - a.t) / (b.t - a.t);
      return {
        rtt: lerp(a.rtt, b.rtt, k),
        kbps: lerp(a.kbps, b.kbps, k),
        loss: lerp(a.loss, b.loss, k),
        jitter: lerp(a.jitter, b.jitter, k),
        down: false,
      };
    }
  }
  return toState(pts[pts.length - 1]);
}

/** Outage intervals in seconds. */
export function outages(s: Scenario): Interval[] {
  const out: Interval[] = [];
  const pts = s.points;
  for (let i = 0; i < pts.length; i++) {
    if (!pts[i].down) continue;
    const end = i + 1 < pts.length ? pts[i + 1].t : s.duration;
    out.push({ start: pts[i].t, end });
  }
  return out;
}

export interface Position {
  lat: number;
  lon: number;
  /** metres per second */
  speed: number;
  /** degrees clockwise from north */
  heading: number;
}

/** Simulated GPS position along the scenario route at time `t`. */
export function positionAt(s: Scenario, t: number): Position | null {
  const r = s.route;
  if (!r || r.length < 2) return null;
  let i = 0;
  while (i < r.length - 2 && t > r[i + 1].t) i++;
  const a = r[i];
  const b = r[i + 1];
  const k = Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)));
  const lat = lerp(a.lat, b.lat, k);
  const lon = lerp(a.lon, b.lon, k);
  const dist = haversine(a.lat, a.lon, b.lat, b.lon);
  const speed = dist / (b.t - a.t);
  const heading = bearing(a.lat, a.lon, b.lat, b.lon);
  return { lat, lon, speed, heading };
}

export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function bearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180;
  const y = Math.sin((lon2 - lon1) * toRad) * Math.cos(lat2 * toRad);
  const x =
    Math.cos(lat1 * toRad) * Math.sin(lat2 * toRad) -
    Math.sin(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.cos((lon2 - lon1) * toRad);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function lerp(a: number, b: number, k: number): number {
  return a + (b - a) * k;
}

function toState(p: TracePoint): NetState {
  return { rtt: p.rtt, kbps: p.kbps, loss: p.loss, jitter: p.jitter, down: !!p.down };
}

/** Small deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
