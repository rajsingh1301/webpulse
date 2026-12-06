import { createWebPulse, type WebPulse } from '../sdk/index.ts';
import { getScenario, positionAt, SCENARIOS, type Scenario } from '../shared/scenarios.ts';
import { BaselineApi, mapUrl, PulseApi, type Api, type AppMode } from './api.ts';
import { runAutopilot } from './autopilot.ts';
import { h, mount } from './dom.ts';
import { createHud, LEVEL_TEXT } from './hud.ts';
import { RiderApp } from './rider.ts';

const params = new URLSearchParams(location.search);
const mode = (['baseline', 'reactive', 'predictive'].includes(params.get('mode') ?? '') ? params.get('mode') : 'predictive') as AppMode;
const embed = params.get('embed') === '1';
const session = params.get('session') ?? soloSession();
const memoryNs = params.get('memory') ?? 'device';

function soloSession(): string {
  const key = 'webpulse:solo-session';
  try {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const s = `solo-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(key, s);
    return s;
  } catch {
    return `solo-${Math.random().toString(36).slice(2, 10)}`;
  }
}

let pulse: WebPulse | null = null;
let api: Api;
if (mode === 'baseline') {
  api = new BaselineApi(session);
} else {
  pulse = createWebPulse({
    mode,
    headers: { 'x-wp-session': session },
    namespace: session,
    memoryNamespace: memoryNs,
    location: params.get('gps') === '1' ? 'browser' : 'manual',
  });
  api = new PulseApi(pulse);
}

const netBadge = (): HTMLElement | null => {
  if (!pulse) return h('span', { class: 'chip chip-plain' }, 'Standard app');
  const lvl = pulse.level;
  return h('span', { class: `chip chip-${lvl}` }, h('i', { class: 'dot' }), LEVEL_TEXT[lvl]);
};

const syncLabel = (): string => {
  if (!pulse) return 'New orders checked every 15 s, always';
  const t = pulse.getState().sync[0];
  if (!t) return 'New orders';
  return t.everyMs === null ? 'New-order checks paused to spare the link' : `New orders checked every ${Math.round(t.everyMs / 1000)} s`;
};
const mapNote = (m: { quality: 'hd' | 'lite'; fromCache: boolean }): string =>
  pulse && pulse.mode === 'predictive' && m.quality === 'lite' && !m.fromCache ? 'lighter because a drop is near' : '';

const appRoot = h('div', { class: 'phone-screen' });
const app = new RiderApp(appRoot, api, { session, netBadge, syncLabel, mapNote });
pulse?.subscribe(() => app.render());

// Prefetch what the rider will need next when a drop is predicted.
pulse?.onPrefetch(() => {
  const next = app.orders.filter((o) => o.status !== 'delivered').slice(0, 5);
  return ['/api/orders', ...next.map((o) => `/api/orders/${o.id}`), ...next.map((o) => ({ url: mapUrl(o.id, 'lite'), as: 'blob' as const }))];
});

// Periodic sync: check for new orders. With WebPulse the rate follows the forecast;
// the standard app polls on a fixed timer whatever the network is doing.
if (pulse) pulse.every('new orders', () => app.refreshOrders(), { healthy: 15_000, atRisk: 30_000 });
else setInterval(() => void app.refreshOrders().catch(() => undefined), 15_000);

// ------------------------------------------------------------------ simulated GPS for route scenarios

let gpsTimer: ReturnType<typeof setInterval> | null = null;
function simulateGps(s: Scenario, startAt: number): void {
  if (gpsTimer) clearInterval(gpsTimer);
  if (!s.route || !pulse) return;
  const p = pulse;
  const tick = () => {
    const t = (Date.now() - startAt) / 1000;
    if (t > s.duration + 5) {
      if (gpsTimer) clearInterval(gpsTimer);
      return;
    }
    const pos = positionAt(s, Math.max(0, t));
    if (pos) p.setPosition({ t: Date.now(), lat: pos.lat, lon: pos.lon, speed: t < 0 ? 0 : pos.speed, heading: pos.heading });
  };
  tick();
  gpsTimer = setInterval(tick, 1000);
}

// ------------------------------------------------------------------ runs (Compare page / benchmark)

let running = false;
let stopFlag = false;
let finished = false;
async function run(scenarioId: string, startAt: number, autopilot: boolean): Promise<void> {
  const s = getScenario(scenarioId);
  if (!s || running) return;
  running = true;
  stopFlag = false;
  simulateGps(s, startAt);
  if (autopilot) {
    await new Promise((r) => setTimeout(r, Math.max(0, startAt - Date.now())));
    await runAutopilot(app, startAt + s.duration * 1000 - 8000, () => stopFlag);
  }
  running = false;
  finished = true;
}

function snapshot() {
  const st = pulse?.getState();
  return {
    type: 'metrics' as const,
    session,
    mode,
    metrics: app.metrics,
    level: pulse?.level ?? null,
    risk: st?.forecast?.risk ?? null,
    eta: st?.forecast?.etaSec ?? null,
    outbox: st?.outbox.size ?? 0,
    doing: st?.ledger[0] ? { text: st.ledger[0].text, kind: st.ledger[0].kind, t: st.ledger[0].t } : null,
    transitions: pulse?.transitions ?? [],
    finished,
  };
}

declare global {
  interface Window {
    __wp: { app: RiderApp; pulse: WebPulse | null; run: typeof run; snapshot: typeof snapshot; stop: () => void };
  }
}
window.__wp = { app, pulse, run, snapshot, stop: () => (stopFlag = true) };

window.addEventListener('message', (e) => {
  if (e.origin !== location.origin) return;
  const msg = e.data as { type?: string; scenario?: string; startAt?: number; autopilot?: boolean };
  if (msg.type === 'run' && msg.scenario && msg.startAt) void run(msg.scenario, msg.startAt, msg.autopilot !== false);
  if (msg.type === 'stop') stopFlag = true;
});
if (embed && window.parent !== window) {
  setInterval(() => window.parent.postMessage(snapshot(), location.origin), 500);
}

// ------------------------------------------------------------------ standalone page chrome

function labPanel(): HTMLElement {
  const status = h('div', { class: 'lab-status' }, 'Network: real');
  const start = async (scenario: string) => {
    const r = await fetch('/lab/start', { method: 'POST', body: JSON.stringify({ sessions: [session], scenario, delayMs: 3000 }) });
    const { startAt } = (await r.json()) as { startAt: number };
    const s = getScenario(scenario);
    if (s) simulateGps(s, startAt);
    status.textContent = `Playing "${s?.name}" for ${s?.duration}s`;
  };
  const manual = async (down: boolean) => {
    await fetch('/lab/manual', { method: 'POST', body: JSON.stringify({ session, state: down ? { rtt: 60, kbps: 0, loss: 1, down: true } : null }) });
    status.textContent = down ? 'Network: cut' : 'Network: real';
  };
  return h(
    'section',
    { class: 'lab' },
    h('h3', {}, '🧪 Network Lab'),
    h('p', { class: 'muted' }, 'Make the network bad for this app only. Pick a real-life situation (80 s each), or cut the network yourself.'),
    h('div', { class: 'lab-buttons' }, SCENARIOS.map((s) => h('button', { class: 'btn small', title: s.description, onclick: () => void start(s.id) }, s.name))),
    h(
      'div',
      { class: 'lab-buttons' },
      h('button', { class: 'btn small danger', onclick: () => void manual(true) }, 'Cut network'),
      h('button', { class: 'btn small', onclick: () => void manual(false) }, 'Restore'),
      h('button', { class: 'btn small', onclick: () => void runAutopilot(app, Date.now() + 75_000) }, '▶ Autopilot'),
    ),
    status,
    h(
      'div',
      { class: 'lab-modes' },
      'Mode: ',
      (['predictive', 'reactive', 'baseline'] as const).map((m) =>
        h('a', { href: `/app?mode=${m}`, class: m === mode ? 'active' : '' }, m === 'predictive' ? 'WebPulse' : m === 'reactive' ? 'Offline-first' : 'Standard'),
      ),
    ),
  );
}

const page = document.getElementById('root') as HTMLElement;
if (embed) {
  document.body.classList.add('embed');
  mount(page, h('div', { class: 'embed-wrap' }, h('div', { class: 'phone' }, appRoot), pulse ? createHud(pulse, { compact: true }) : ''));
} else {
  mount(
    page,
    h(
      'div',
      { class: 'solo' },
      h('div', { class: 'phone' }, appRoot),
      h(
        'aside',
        { class: 'side' },
        h('div', { class: 'side-top' }, h('a', { class: 'brand', href: '/' }, h('span', { class: 'logo' }), 'WebPulse'), h('a', { class: 'btn small', href: '/compare' }, 'Side-by-side comparison →')),
        h(
          'div',
          { class: 'intro' },
          h('b', {}, mode === 'baseline' ? 'This is a standard app, without WebPulse.' : mode === 'reactive' ? 'This app saves work offline but does not predict.' : 'A delivery rider’s app, running WebPulse.'),
          h('p', {}, 'Tap an order on the phone to use it. Then use the Network Lab below to make the network bad, and watch the panel: it shows what the network is about to do and what WebPulse does about it.'),
        ),
        pulse ? createHud(pulse) : h('p', { class: 'muted' }, 'Standard mode: no forecast, no offline support.'),
        labPanel(),
      ),
    ),
  );
}

if ('serviceWorker' in navigator && !embed) {
  navigator.serviceWorker.register('/sw.js').catch(() => undefined);
}

void (async () => {
  await pulse?.start();
  await app.loadOrders();
  app.render();
})();
