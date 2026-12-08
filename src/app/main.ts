import { createWebPulse, type WebPulse } from '../sdk/index.ts';
import { getScenario, positionAt, SCENARIOS, stateAt, type Scenario } from '../shared/scenarios.ts';
import { BaselineApi, mapUrl, PulseApi, type Api, type AppMode } from './api.ts';
import { runAutopilot } from './autopilot.ts';
import { h, mount, topbar } from './dom.ts';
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
  if (!pulse) return 'Checking for orders every 15 s';
  const t = pulse.getState().sync[0];
  if (!t) return '';
  return t.everyMs === null ? 'Order checks paused' : `Checking for orders every ${Math.round(t.everyMs / 1000)} s`;
};
const mapNote = (m: { quality: 'hd' | 'lite'; fromCache: boolean }): string =>
  pulse && pulse.mode === 'predictive' && m.quality === 'lite' && !m.fromCache ? 'drop expected' : '';

const appRoot = h('div', { class: 'phone-app' });
const app = new RiderApp(appRoot, api, { session, netBadge, syncLabel, mapNote });

// ------------------------------------------------------------------ the phone around the app

/** The emulated network right now, as the phone's own status bar would see it (same for every app version). */
let scenarioNow: { s: Scenario; startAt: number } | null = null;
let manualNow: { down: boolean; rtt: number; loss: number } | null = null;

function signalBars(): number {
  let st: { down: boolean; rtt: number; loss: number } | null = manualNow;
  if (!st && scenarioNow) {
    const t = (Date.now() - scenarioNow.startAt) / 1000;
    if (t >= 0) st = stateAt(scenarioNow.s, t);
  }
  if (!st) return 4;
  if (st.down) return 0;
  if (st.rtt <= 150 && st.loss < 0.03) return 4;
  if (st.rtt <= 400 && st.loss < 0.08) return 3;
  if (st.rtt <= 1000) return 2;
  return 1;
}

function phone(): HTMLElement {
  const time = h('span', { class: 'sb-time' });
  const signal = h('span', { class: 'sb-signal' }, [1, 2, 3, 4].map((i) => h('i', { class: `b${i}` })));
  const net = h('span', { class: 'sb-net' });
  const statusBar = h(
    'div',
    { class: 'status-bar', 'aria-hidden': 'true' },
    time,
    h('span', { class: 'island' }),
    h('span', { class: 'sb-right' }, signal, net, h('span', { class: 'sb-battery' }, h('i'))),
  );
  const update = () => {
    time.textContent = new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s?[ap]m$/i, '');
    const bars = signalBars();
    signal.dataset.bars = String(bars);
    net.textContent = bars === 0 ? 'No service' : '4G';
  };
  update();
  setInterval(update, 500);
  return h('div', { class: 'phone' }, h('div', { class: 'phone-screen' }, statusBar, appRoot, h('span', { class: 'home-indicator', 'aria-hidden': 'true' })));
}
pulse?.subscribe(() => app.render());

// Prefetch what the rider will need next when a drop is predicted.
pulse?.onPrefetch(() => {
  const next = app.orders.filter((o) => o.status !== 'delivered').slice(0, 5);
  return ['/api/orders', ...next.map((o) => `/api/orders/${o.id}`), ...next.map((o) => ({ url: mapUrl(o.id, 'lite'), as: 'blob' as const }))];
});

// Always keep the next two orders (details + light map, a few KB) saved while the link is healthy,
// so even a drop with no warning (a lift door) finds them. Not prediction: both SDK modes do it.
// `?ready=0` turns it off (used only for A/B benchmark runs).
if (params.get('ready') !== '0') {
  pulse?.keepReady(() =>
    app.orders
      .filter((o) => o.status !== 'delivered')
      .slice(0, 2)
      .flatMap((o) => [`/api/orders/${o.id}`, { url: mapUrl(o.id, 'lite'), as: 'blob' as const }]),
  );
}

// Periodic sync: check for new orders. With WebPulse the rate follows the forecast;
// the standard app polls on a fixed timer whatever the network is doing.
if (pulse) pulse.every('new orders', () => app.refreshOrders(), { healthy: 15_000, atRisk: 30_000 });
else setInterval(() => void app.refreshOrders().catch(() => undefined), 15_000);

// ------------------------------------------------------------------ simulated GPS for route scenarios

let gpsTimer: ReturnType<typeof setInterval> | null = null;
function simulateGps(s: Scenario, startAt: number): void {
  scenarioNow = { s, startAt };
  manualNow = null;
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
  const REAL = 'Real network';
  const status = h('p', { class: 'lab-status', role: 'status', 'aria-live': 'polite' }, REAL);
  const setStatus = (text: string, kind: 'ok' | 'warn' | 'error' = 'ok') => {
    status.textContent = text;
    status.className = `lab-status lab-${kind}`;
  };
  const post = async (path: string, body: unknown): Promise<Response> => {
    let res: Response;
    try {
      res = await fetch(path, { method: 'POST', body: JSON.stringify(body) });
    } catch {
      throw new Error('Can’t reach the demo server. Run `npm start`, then reload.');
    }
    if (!res.ok) throw new Error(`Demo server error ${res.status}. Restart it with \`npm start\`.`);
    return res;
  };

  // ---- which situation is playing, with a progress bar and time left
  const scnButtons = new Map<string, HTMLButtonElement>();
  const bar = h('i');
  const progress = h('div', { class: 'lab-progress', hidden: true, 'aria-hidden': 'true' }, bar);
  let playing: ReturnType<typeof setInterval> | null = null;
  const clearPlaying = () => {
    if (playing) clearInterval(playing);
    playing = null;
    progress.hidden = true;
    for (const b of scnButtons.values()) b.setAttribute('aria-pressed', 'false');
  };

  // ---- network on/off switch
  let networkOff = false;
  const switchLabel = h('span', { class: 'switch-label' }, 'Network on');
  const toggle = h('button', { class: 'net-switch', type: 'button', role: 'switch', 'aria-checked': 'true', 'aria-label': 'Network' }, h('span', { class: 'switch-track', 'aria-hidden': 'true' }, h('i')), switchLabel) as HTMLButtonElement;
  const showOff = (off: boolean) => {
    networkOff = off;
    switchLabel.textContent = off ? 'Network off' : 'Network on';
    toggle.setAttribute('aria-checked', String(!off));
  };
  const setOff = async (off: boolean) => {
    try {
      await post('/lab/manual', { session, state: off ? { rtt: 60, kbps: 0, loss: 1, down: true } : null });
      manualNow = off ? { down: true, rtt: 9999, loss: 1 } : null;
      if (!off) scenarioNow = null;
      clearPlaying();
      showOff(off);
      setStatus(off ? 'Network off. Keep working: changes are saved on the phone.' : REAL, off ? 'warn' : 'ok');
    } catch (e) {
      setStatus((e as Error).message, 'error');
    }
  };
  toggle.addEventListener('click', () => void setOff(!networkOff));

  const start = async (scenario: string) => {
    try {
      const r = await post('/lab/start', { sessions: [session], scenario, delayMs: 3000 });
      const { startAt } = (await r.json()) as { startAt: number };
      const s = getScenario(scenario);
      if (s) simulateGps(s, startAt);
      showOff(false);
      clearPlaying();
      const name = s?.name ?? 'Situation';
      const duration = s?.duration ?? 80;
      scnButtons.get(scenario)?.setAttribute('aria-pressed', 'true');
      progress.hidden = false;
      const update = () => {
        const now = Date.now();
        if (now < startAt) {
          bar.style.width = '0%';
          setStatus(`${name} starts in ${Math.ceil((startAt - now) / 1000)} s.`, 'warn');
          return;
        }
        const done = (now - startAt) / 1000;
        if (done >= duration) {
          clearPlaying();
          setStatus(`${name} finished.`, 'ok');
          return;
        }
        bar.style.width = `${(done / duration) * 100}%`;
        setStatus(`${name}: ${Math.ceil(duration - done)} s left.`, 'warn');
      };
      update();
      playing = setInterval(update, 250);
    } catch (e) {
      setStatus((e as Error).message, 'error');
    }
  };

  // ---- custom network form, with validation
  const field = (id: string, label: string, value: string, unit: string) => {
    const input = h('input', { id, name: id, type: 'text', inputmode: 'decimal', value, autocomplete: 'off', 'aria-describedby': `${id}-err` }) as HTMLInputElement;
    const err = h('span', { class: 'field-error', id: `${id}-err` });
    const wrap = h('div', { class: 'field' }, h('label', { for: id }, label), h('div', { class: 'with-unit' }, input, h('span', { class: 'unit' }, unit)), err);
    return { input, err, wrap };
  };
  const rtt = field('net-rtt', 'Latency', '400', 'ms');
  const kbps = field('net-kbps', 'Speed', '800', 'kbps');
  const loss = field('net-loss', 'Loss', '5', '%');
  const rules: Array<{ f: typeof rtt; min: number; max: number }> = [
    { f: rtt, min: 1, max: 5000 },
    { f: kbps, min: 10, max: 100000 },
    { f: loss, min: 0, max: 100 },
  ];
  const validate = (r: (typeof rules)[number]): number | null => {
    const raw = r.f.input.value.trim();
    let msg = '';
    const n = Number(raw);
    if (raw === '') msg = 'Enter a value.';
    else if (!/^\d+(\.\d+)?$/.test(raw) || !Number.isFinite(n)) msg = 'Numbers only.';
    else if (n < r.min || n > r.max) msg = `Use ${r.min.toLocaleString('en-IN')} to ${r.max.toLocaleString('en-IN')}.`;
    r.f.err.textContent = msg;
    r.f.input.setAttribute('aria-invalid', msg ? 'true' : 'false');
    return msg ? null : n;
  };
  for (const r of rules) r.f.input.addEventListener('blur', () => validate(r));
  const form = h(
    'form',
    { class: 'net-form', novalidate: true },
    h('div', { class: 'fields' }, rtt.wrap, kbps.wrap, loss.wrap),
    h('div', { class: 'lab-buttons' }, h('button', { class: 'btn small primary', type: 'submit' }, 'Apply'), h('button', { class: 'btn small', type: 'button', onclick: () => void setOff(false) }, 'Use real network')),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const values = rules.map(validate);
    const firstBad = rules.find((_, i) => values[i] === null);
    if (firstBad) {
      firstBad.f.input.focus();
      setStatus('Fix the highlighted field.', 'error');
      return;
    }
    const [r, k, l] = values as number[];
    try {
      await post('/lab/manual', { session, state: { rtt: r, kbps: k, loss: l / 100, jitter: Math.round(r * 0.2), down: false } });
      manualNow = { down: false, rtt: r, loss: l / 100 };
      scenarioNow = null;
      clearPlaying();
      showOff(false);
      setStatus(`Network set to ${r} ms, ${k} kbps, ${l}% loss.`, 'warn');
    } catch (err) {
      setStatus((err as Error).message, 'error');
    }
  });

  const autopilot = h('button', { class: 'btn small', type: 'button' }, 'Play a shift') as HTMLButtonElement;
  autopilot.addEventListener('click', async () => {
    autopilot.disabled = true;
    autopilot.textContent = 'Playing (75 s)…';
    await runAutopilot(app, Date.now() + 75_000);
    autopilot.disabled = false;
    autopilot.textContent = 'Play a shift';
  });

  return h(
    'section',
    { class: 'lab', 'aria-labelledby': 'lab-title' },
    h('div', { class: 'lab-head' }, h('h2', { id: 'lab-title' }, 'Network lab'), h('span', { class: 'muted' }, 'Affects this app only')),
    h(
      'div',
      { class: 'lab-scenarios', role: 'group', 'aria-label': 'Play a network situation' },
      SCENARIOS.map((s) => {
        const b = h('button', { class: 'scn-btn', type: 'button', title: s.description, 'aria-pressed': 'false', onclick: () => void start(s.id) }, s.name) as HTMLButtonElement;
        scnButtons.set(s.id, b);
        return b;
      }),
    ),
    progress,
    h('div', { class: 'lab-row' }, toggle, autopilot),
    h('details', { class: 'custom-net' }, h('summary', {}, 'Custom network'), form),
    status,
  );
}

const page = document.getElementById('root') as HTMLElement;
if (embed) {
  document.body.classList.add('embed');
  mount(page, h('div', { class: 'embed-wrap' }, phone(), pulse ? createHud(pulse, { compact: true }) : ''));
} else {
  const VERSIONS = [
    ['predictive', 'WebPulse'],
    ['reactive', 'Offline-first'],
    ['baseline', 'Standard'],
  ] as const;
  mount(
    page,
    h(
      'div',
      { class: 'page' },
      topbar('/app'),
      h(
        'div',
        { class: 'solo' },
        phone(),
        h(
          'aside',
          { class: 'side' },
          h(
            'div',
            { class: 'intro' },
            h('nav', { class: 'versions', 'aria-label': 'App version' }, VERSIONS.map(([m, label]) => h('a', { href: `/app?mode=${m}`, 'aria-current': m === mode ? 'page' : null }, label))),
            h('p', {}, 'Open the next order on the phone, then pick a network.'),
          ),
          labPanel(),
          pulse ? createHud(pulse) : h('p', { class: 'muted no-hud' }, 'The standard app has no forecast.'),
        ),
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
