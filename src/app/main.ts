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
  const status = h('p', { class: 'lab-status', role: 'status', 'aria-live': 'polite' }, 'Using your real network.');
  const setStatus = (text: string, kind: 'ok' | 'warn' | 'error' = 'ok') => {
    status.textContent = text;
    status.className = `lab-status lab-${kind}`;
  };
  const post = async (path: string, body: unknown): Promise<Response> => {
    let res: Response;
    try {
      res = await fetch(path, { method: 'POST', body: JSON.stringify(body) });
    } catch {
      throw new Error('Can’t reach the demo server. Is `npm start` still running in your terminal?');
    }
    if (!res.ok) throw new Error(`The demo server answered ${res.status}. Restart it with \`npm start\` and reload this page.`);
    return res;
  };

  let networkOff = false;
  const toggle = h('button', { class: 'btn small danger', type: 'button', 'aria-pressed': 'false' }, 'Turn network off') as HTMLButtonElement;
  const setOff = async (off: boolean) => {
    try {
      await post('/lab/manual', { session, state: off ? { rtt: 60, kbps: 0, loss: 1, down: true } : null });
      networkOff = off;
      toggle.textContent = off ? 'Turn network back on' : 'Turn network off';
      toggle.setAttribute('aria-pressed', String(off));
      toggle.className = `btn small ${off ? 'primary' : 'danger'}`;
      setStatus(off ? 'Network is off for this app. Keep using it: your work is saved on the phone.' : 'Using your real network.', off ? 'warn' : 'ok');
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
      networkOff = false;
      toggle.textContent = 'Turn network off';
      toggle.className = 'btn small danger';
      setStatus(`Playing “${s?.name}” for ${s?.duration} s, starting in 3 s. Watch the forecast panel.`, 'warn');
    } catch (e) {
      setStatus((e as Error).message, 'error');
    }
  };

  // ---- custom network form, with validation
  const field = (id: string, label: string, hint: string, value: string, unit: string) => {
    const input = h('input', { id, name: id, type: 'text', inputmode: 'decimal', value, autocomplete: 'off', 'aria-describedby': `${id}-hint ${id}-err` }) as HTMLInputElement;
    const err = h('span', { class: 'field-error', id: `${id}-err` });
    const wrap = h('div', { class: 'field' }, h('label', { for: id }, label), h('div', { class: 'with-unit' }, input, h('span', { class: 'unit' }, unit)), h('span', { class: 'field-help', id: `${id}-hint` }, hint), err);
    return { input, err, wrap };
  };
  const rtt = field('net-rtt', 'Latency', 'Round-trip time. Good 4G is 50–100 ms.', '400', 'ms');
  const kbps = field('net-kbps', 'Speed', 'Download speed. Weak 4G is about 500.', '800', 'kbps');
  const loss = field('net-loss', 'Packet loss', 'Share of packets lost, 0 to 100.', '5', '%');
  const rules: Array<{ f: typeof rtt; name: string; min: number; max: number }> = [
    { f: rtt, name: 'Latency', min: 1, max: 5000 },
    { f: kbps, name: 'Speed', min: 10, max: 100000 },
    { f: loss, name: 'Packet loss', min: 0, max: 100 },
  ];
  const validate = (r: (typeof rules)[number]): number | null => {
    const raw = r.f.input.value.trim();
    let msg = '';
    const n = Number(raw);
    if (raw === '') msg = `Enter a value for ${r.name.toLowerCase()}.`;
    else if (!/^\d+(\.\d+)?$/.test(raw) || !Number.isFinite(n)) msg = 'Use a number, without letters or symbols.';
    else if (n < r.min || n > r.max) msg = `Use a value from ${r.min.toLocaleString('en-IN')} to ${r.max.toLocaleString('en-IN')}.`;
    r.f.err.textContent = msg;
    r.f.input.setAttribute('aria-invalid', msg ? 'true' : 'false');
    return msg ? null : n;
  };
  for (const r of rules) r.f.input.addEventListener('blur', () => validate(r));
  const form = h(
    'form',
    { class: 'net-form', novalidate: true },
    h('b', {}, 'Or set your own network'),
    h('div', { class: 'fields' }, rtt.wrap, kbps.wrap, loss.wrap),
    h('div', { class: 'lab-buttons' }, h('button', { class: 'btn small primary', type: 'submit' }, 'Apply this network'), h('button', { class: 'btn small', type: 'button', onclick: () => void setOff(false) }, 'Back to real network')),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const values = rules.map(validate);
    const firstBad = rules.find((_, i) => values[i] === null);
    if (firstBad) {
      firstBad.f.input.focus();
      setStatus('Fix the highlighted field to apply the network.', 'error');
      return;
    }
    const [r, k, l] = values as number[];
    try {
      await post('/lab/manual', { session, state: { rtt: r, kbps: k, loss: l / 100, jitter: Math.round(r * 0.2), down: false } });
      networkOff = false;
      toggle.textContent = 'Turn network off';
      toggle.className = 'btn small danger';
      setStatus(`Network set to ${r} ms, ${k} kbps, ${l}% loss.`, 'warn');
    } catch (err) {
      setStatus((err as Error).message, 'error');
    }
  });

  const autopilot = h('button', { class: 'btn small', type: 'button' }, '▶ Play a rider’s shift automatically') as HTMLButtonElement;
  autopilot.addEventListener('click', async () => {
    autopilot.disabled = true;
    autopilot.textContent = 'Shift playing… (75 s)';
    await runAutopilot(app, Date.now() + 75_000);
    autopilot.disabled = false;
    autopilot.textContent = '▶ Play a rider’s shift automatically';
  });

  return h(
    'section',
    { class: 'lab', 'aria-labelledby': 'lab-title' },
    h('h3', { id: 'lab-title' }, '🧪 Network Lab'),
    h('p', { class: 'muted' }, 'Make the network bad for this app only, then use the app on the left as usual.'),
    h('b', {}, 'Replay a real-life situation (80 s each)'),
    h('div', { class: 'lab-buttons' }, SCENARIOS.map((s) => h('button', { class: 'btn small', type: 'button', title: s.description, onclick: () => void start(s.id) }, s.name))),
    h('div', { class: 'lab-buttons' }, toggle, autopilot),
    form,
    status,
    h(
      'div',
      { class: 'lab-modes', role: 'group', 'aria-label': 'App version' },
      h('span', { class: 'muted' }, 'Compare versions:'),
      (['predictive', 'reactive', 'baseline'] as const).map((m) =>
        h('a', { href: `/app?mode=${m}`, class: m === mode ? 'active' : '', 'aria-current': m === mode ? 'page' : null }, m === 'predictive' ? 'WebPulse' : m === 'reactive' ? 'Offline-first' : 'Standard'),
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
        h('div', { class: 'side-top' }, h('a', { class: 'brand', href: '/' }, h('span', { class: 'logo' }), 'WebPulse'), h('a', { class: 'btn small', href: '/compare' }, 'See all three side by side')),
        h(
          'div',
          { class: 'intro' },
          h('b', {}, mode === 'baseline' ? 'This is a standard app, without WebPulse.' : mode === 'reactive' ? 'This app saves work offline but does not predict.' : 'A delivery rider’s app, running WebPulse.'),
          h('ol', { class: 'intro-steps' }, h('li', {}, 'Tap the highlighted order on the phone and follow the green button.'), h('li', {}, 'In the Network Lab below, pick a situation like “Metro tunnel”.'), h('li', {}, 'Watch the panel: it says what the network is about to do and what WebPulse did about it.')),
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
