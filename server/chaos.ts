import { getScenario, stateAt, type NetState, type Scenario } from '../src/shared/scenarios.ts';

/**
 * Per-session network emulator. Every /api and /pulse request of a session
 * is delayed, bandwidth-limited, hit by packet loss or held during outages
 * according to the session's scenario, so the browser sees a realistic link.
 */

interface Run {
  scenario: Scenario;
  startAt: number;
}

interface Manual {
  state: NetState;
}

const runs = new Map<string, Run>();
const manual = new Map<string, Manual>();

export function startScenario(sessionIds: string[], scenarioId: string, delayMs: number): number | null {
  const scenario = getScenario(scenarioId);
  if (!scenario) return null;
  const startAt = Date.now() + delayMs;
  for (const id of sessionIds) {
    runs.set(id, { scenario, startAt });
    manual.delete(id);
  }
  return startAt;
}

export function stopScenario(sessionIds: string[]): void {
  for (const id of sessionIds) {
    runs.delete(id);
    manual.delete(id);
  }
}

export function setManual(sessionId: string, state: NetState | null): void {
  runs.delete(sessionId);
  if (state) manual.set(sessionId, { state });
  else manual.delete(sessionId);
}

export interface LiveState {
  scenario: string | null;
  t: number | null;
  duration: number | null;
  startAt: number | null;
  state: NetState | null;
}

export function liveState(sessionId: string, now = Date.now()): LiveState {
  const m = manual.get(sessionId);
  if (m) return { scenario: 'manual', t: null, duration: null, startAt: null, state: m.state };
  const r = runs.get(sessionId);
  if (!r) return { scenario: null, t: null, duration: null, startAt: null, state: null };
  const t = (now - r.startAt) / 1000;
  // Before start and after the end the link is the scenario's first / last state.
  return { scenario: r.scenario.id, t, duration: r.scenario.duration, startAt: r.startAt, state: stateAt(r.scenario, Math.max(0, t)) };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)));

export interface Link {
  /** wait for the network to carry `bytes` in one direction; false if the client went away */
  travel(bytes: number): Promise<boolean>;
  /** current state (null = no emulation) */
  state(): NetState | null;
}

export function link(sessionId: string, isClosed: () => boolean): Link {
  const state = () => liveState(sessionId).state;
  return {
    state,
    async travel(bytes: number): Promise<boolean> {
      let s = state();
      if (!s) return !isClosed();
      // No network: packets go nowhere until it comes back (or the client gives up).
      while (s && s.down) {
        if (isClosed()) return false;
        await sleep(200);
        s = state();
      }
      if (!s) return !isClosed();
      let delay = s.rtt / 2 + (Math.random() * 2 - 1) * s.jitter * 0.5;
      if (s.kbps > 0) delay += (bytes * 8) / s.kbps;
      // Lost packet: TCP retransmission timeout.
      if (Math.random() < s.loss) delay += 1000 + Math.random() * 1500;
      await sleep(Math.max(2, delay));
      // The link may have died while we were in flight.
      s = state();
      while (s && s.down) {
        if (isClosed()) return false;
        await sleep(200);
        s = state();
      }
      return !isClosed();
    },
  };
}
