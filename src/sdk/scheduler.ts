import type { Level, Mode } from './types.ts';

export interface SyncOptions {
  /** interval on a healthy link, ms */
  healthy?: number;
  /** interval while a drop is predicted (amber), ms; slower to spare a weak link */
  atRisk?: number;
}

export interface SyncTaskInfo {
  name: string;
  /** current interval in ms, or null when paused */
  everyMs: number | null;
  lastRun: number | null;
  runs: number;
}

interface Task {
  name: string;
  run: () => Promise<unknown> | unknown;
  healthy: number;
  atRisk: number;
  timer: ReturnType<typeof setTimeout> | null;
  lastRun: number | null;
  runs: number;
  busy: boolean;
}

/**
 * How often periodic sync should run at each network level.
 *  predictive: healthy → normal rate; amber → slower (one immediate run happens on entry);
 *              red / offline → paused.
 *  reactive:   normal rate unless offline.
 */
export function intervalFor(level: Level, mode: Mode, healthy: number, atRisk: number): number | null {
  if (level === 'offline') return null;
  if (mode === 'reactive') return healthy;
  if (level === 'green') return healthy;
  if (level === 'amber') return atRisk;
  return null;
}

/** When the level changes, should every task run right away? */
export function runNowOnChange(from: Level, to: Level, mode: Mode): boolean {
  if (from === 'offline' && to !== 'offline') return true; // back online: catch up
  if (mode !== 'predictive') return false;
  if (from === 'green' && to === 'amber') return true; // last fresh copy before the drop
  if ((from === 'red' || from === 'amber') && to === 'green') return true; // healthy again
  return false;
}

/** Periodic sync whose frequency follows the network forecast. */
export class SyncScheduler {
  private tasks: Task[] = [];
  private level: Level = 'green';
  private mode: Mode;
  private onRun: (name: string, ok: boolean) => void;
  private active = false;

  constructor(mode: Mode, onRun: (name: string, ok: boolean) => void = () => undefined) {
    this.mode = mode;
    this.onRun = onRun;
  }

  add(name: string, run: () => Promise<unknown> | unknown, opts: SyncOptions = {}): () => void {
    const task: Task = { name, run, healthy: opts.healthy ?? 15_000, atRisk: opts.atRisk ?? 30_000, timer: null, lastRun: null, runs: 0, busy: false };
    this.tasks.push(task);
    if (this.active) this.schedule(task);
    return () => {
      if (task.timer) clearTimeout(task.timer);
      this.tasks = this.tasks.filter((t) => t !== task);
    };
  }

  start(level: Level): void {
    this.active = true;
    this.level = level;
    for (const t of this.tasks) this.schedule(t);
  }

  stop(): void {
    this.active = false;
    for (const t of this.tasks) {
      if (t.timer) clearTimeout(t.timer);
      t.timer = null;
    }
  }

  /** Re-plan every task for a new level. Returns true if tasks were run immediately. */
  setLevel(from: Level, to: Level): boolean {
    this.level = to;
    if (!this.active) return false;
    const now = runNowOnChange(from, to, this.mode);
    for (const t of this.tasks) {
      if (now) void this.runTask(t);
      else this.schedule(t);
    }
    return now && this.tasks.length > 0;
  }

  info(): SyncTaskInfo[] {
    return this.tasks.map((t) => ({ name: t.name, everyMs: intervalFor(this.level, this.mode, t.healthy, t.atRisk), lastRun: t.lastRun, runs: t.runs }));
  }

  private schedule(t: Task): void {
    if (t.timer) clearTimeout(t.timer);
    t.timer = null;
    const every = intervalFor(this.level, this.mode, t.healthy, t.atRisk);
    if (every === null || !this.active) return;
    t.timer = setTimeout(() => void this.runTask(t), every);
  }

  private async runTask(t: Task): Promise<void> {
    if (t.busy) return;
    if (t.timer) clearTimeout(t.timer);
    t.timer = null;
    t.busy = true;
    let ok = true;
    try {
      await t.run();
    } catch {
      ok = false;
    } finally {
      t.busy = false;
      t.lastRun = Date.now();
      t.runs += 1;
      this.onRun(t.name, ok);
      this.schedule(t);
    }
  }
}
