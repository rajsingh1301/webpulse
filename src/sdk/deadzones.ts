import { geohash, project } from './geo.ts';
import type { GeoFix, MemoryHit } from './types.ts';

export interface CellStats {
  /** times the device passed through this cell */
  visits: number;
  /** times the connection was lost in this cell */
  drops: number;
  lastDrop: number;
}

export interface DeadZoneSnapshot {
  version: 1;
  cells: Record<string, CellStats>;
}

const PRECISION = 7;
const LOOKAHEAD_SEC = [0, 2, 4, 6, 8, 10, 12, 15, 18, 21, 24, 27, 30];
const HORIZON_SEC = 45;
const MIN_SPEED = 0.8;

/**
 * Dead-Zone Memory: learns where (geohash cell) the connection tends to die
 * and, given the current position, speed and heading, predicts the risk of
 * entering such a cell in the next ~30 seconds. All data stays on the device.
 */
export class DeadZoneMemory {
  private cells = new Map<string, CellStats>();
  private currentCell: string | null = null;

  constructor(snapshot?: DeadZoneSnapshot | null) {
    if (snapshot?.version === 1) {
      for (const [k, v] of Object.entries(snapshot.cells)) this.cells.set(k, { ...v });
    }
  }

  /** Record a position. Counts a visit each time the device enters a new cell. */
  observe(fix: GeoFix): void {
    const cell = geohash(fix.lat, fix.lon, PRECISION);
    if (cell !== this.currentCell) {
      this.currentCell = cell;
      const s = this.stat(cell);
      s.visits += 1;
    }
  }

  /** Record that the connection was lost at this position. */
  recordDrop(fix: GeoFix): string {
    const cell = geohash(fix.lat, fix.lon, PRECISION);
    const s = this.stat(cell);
    if (s.visits === 0) s.visits = 1;
    s.drops = Math.min(s.drops + 1, s.visits);
    s.lastDrop = fix.t;
    return cell;
  }

  /** Probability-like score that the network dies in this cell, with a Laplace-style prior. */
  cellScore(cell: string): number {
    const s = this.cells.get(cell);
    if (!s || s.drops === 0) return 0;
    return (s.drops + 0.5) / (s.visits + 1);
  }

  predict(fix: GeoFix): MemoryHit | null {
    if (this.cells.size === 0) return null;
    const moving = fix.speed !== null && fix.heading !== null && fix.speed >= MIN_SPEED;
    let best: MemoryHit | null = null;
    const seen = new Set<string>();
    const steps = moving ? LOOKAHEAD_SEC : [0];
    for (const dt of steps) {
      const p = moving ? project(fix.lat, fix.lon, (fix.speed as number) * dt, fix.heading as number) : fix;
      const cell = geohash(p.lat, p.lon, PRECISION);
      if (seen.has(cell)) continue;
      seen.add(cell);
      const score = this.cellScore(cell);
      if (score <= 0) continue;
      // A stationary device in a known dead zone is less certain than one heading into it.
      const proximity = 1 - dt / HORIZON_SEC;
      const risk = score * proximity * (moving ? 1 : 0.7);
      if (!best || risk > best.risk) best = { risk, etaSec: dt, cell };
    }
    return best;
  }

  get size(): number {
    let n = 0;
    for (const s of this.cells.values()) if (s.drops > 0) n++;
    return n;
  }

  knownZones(): Array<{ cell: string } & CellStats> {
    return [...this.cells.entries()].filter(([, s]) => s.drops > 0).map(([cell, s]) => ({ cell, ...s }));
  }

  snapshot(): DeadZoneSnapshot {
    return { version: 1, cells: Object.fromEntries(this.cells) };
  }

  clear(): void {
    this.cells.clear();
    this.currentCell = null;
  }

  private stat(cell: string): CellStats {
    let s = this.cells.get(cell);
    if (!s) {
      s = { visits: 0, drops: 0, lastDrop: 0 };
      this.cells.set(cell, s);
    }
    return s;
  }
}
