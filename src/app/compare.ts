import { outages, SCENARIOS, stateAt, type Scenario } from '../shared/scenarios.ts';
import type { Truth } from '../shared/types.ts';
import { leadTimeSec } from '../shared/metrics.ts';
import type { Transition } from '../sdk/index.ts';
import { fmtMs, h, mount, sleep, svg } from './dom.ts';
import type { Metrics } from './rider.ts';

type Mode = 'baseline' | 'reactive' | 'predictive';
const MODES: Array<{ mode: Mode; title: string; sub: string }> = [
  { mode: 'baseline', title: 'Standard app', sub: 'How most apps work: waits for the server, shows errors' },
  { mode: 'reactive', title: 'Offline-first app', sub: 'Saves work offline, but only reacts after something fails' },
  { mode: 'predictive', title: 'WebPulse app', sub: 'Predicts the drop and gets ready before it happens' },
];

interface Snapshot {
  type: 'metrics';
  session: string;
  mode: Mode;
  metrics: Metrics;
  level: string | null;
  risk: number | null;
  eta: number | null;
  outbox: number;
  transitions: Transition[];
  doing: { text: string; kind: string; t: number } | null;
  finished: boolean;
}

interface Column {
  section?: HTMLElement;
  mode: Mode;
  frame: HTMLIFrameElement;
  board: HTMLElement;
  doing: HTMLElement;
  session: string;
  snap: Snapshot | null;
  truth: Truth | null;
}

const params = new URLSearchParams(location.search);
let scenario: Scenario = SCENARIOS.find((s) => s.id === params.get('scenario')) ?? SCENARIOS[0];
let columns: Column[] = [];
let startAt = 0;
let phase: 'idle' | 'loading' | 'running' | 'settling' | 'done' = 'idle';
let day = Number(sessionStorage.getItem('webpulse:day') ?? '1');

const root = document.getElementById('root') as HTMLElement;
const traceBox = h('div', { class: 'trace' });
const verdict = h('div', { class: 'verdict' });
const grid = h('div', { class: 'grid3' });
const runBtn = h('button', { class: 'btn primary big', onclick: () => void runAll() }, '▶ Run this scenario');
const status = h('div', { class: 'run-status', 'aria-live': 'polite' });
function setStatus(text: string, error = false): void {
  status.textContent = text;
  status.classList.toggle('is-error', error);
}
const dayTag = h('span', { class: 'day-tag' });
const picker = h('div', { class: 'picker', role: 'radiogroup', 'aria-label': 'Network scenario' });
// On phones only one app fits: tabs choose which one is shown.
const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Choose which app to watch' });
let activeTab = 2;
function drawTabs(): void {
  tabs.replaceChildren(
    ...MODES.map((m, i) =>
      h('button', { role: 'tab', class: i === activeTab ? 'active' : '', 'aria-selected': i === activeTab ? 'true' : 'false', onclick: () => {
        activeTab = i;
        drawTabs();
      } }, m.title.replace(' app', '')),
    ),
  );
  columns.forEach((c, i) => c.section?.classList.toggle('tab-active', i === activeTab));
}

function busy(): boolean {
  return phase === 'running' || phase === 'loading' || phase === 'settling';
}

function drawPicker(): void {
  picker.replaceChildren(
    ...SCENARIOS.map((s) =>
      h(
        'button',
        { class: `scn${s.id === scenario.id ? ' active' : ''}`, role: 'radio', 'aria-checked': s.id === scenario.id ? 'true' : 'false', disabled: busy(), onclick: () => select(s) },
        h('b', {}, s.name),
        h('small', {}, s.description),
      ),
    ),
  );
  dayTag.textContent = scenario.route ? `📍 Commute day ${day}: ${day === 1 ? 'WebPulse has never seen this route' : 'WebPulse remembers yesterday’s dead zone'}` : '';
}

function select(s: Scenario): void {
  scenario = s;
  history.replaceState(null, '', `?scenario=${s.id}`);
  drawPicker();
  drawTrace(null);
  setupColumns();
}

// ------------------------------------------------------------------ trace chart

const TW = 1000;
const TH = 130;

/** What the network is doing at time t, in plain words. */
function phaseAt(t: number): { label: string; cls: string } {
  const outs = outages(scenario);
  if (outs.some((o) => t >= o.start && t < o.end)) return { label: 'No network', cls: 'ph-down' };
  const st = stateAt(scenario, t);
  const base = stateAt(scenario, 0);
  if (st.rtt > base.rtt * 2.5 || st.loss >= 0.05) return { label: 'Signal getting worse', cls: 'ph-fade' };
  if (outs.some((o) => t >= o.end && t < o.end + 6)) return { label: 'Network back, recovering', cls: 'ph-rec' };
  return { label: 'Healthy network', cls: 'ph-ok' };
}

function warnTimes(): number[] {
  const p = columns.find((c) => c.mode === 'predictive')?.snap;
  if (!p || !startAt) return [];
  return p.transitions.filter((tr) => tr.from === 'green' && tr.to !== 'green').map((tr) => (tr.t - startAt) / 1000);
}

function drawTrace(t: number | null): void {
  const s = scenario;
  const x = (sec: number) => (sec / s.duration) * TW;
  const y = (rtt: number) => {
    const v = Math.log10(Math.min(Math.max(rtt, 20), 3000));
    return TH - 16 - ((v - Math.log10(20)) / (Math.log10(3000) - Math.log10(20))) * (TH - 34);
  };
  const svgRoot = svg('svg', { viewBox: `0 0 ${TW} ${TH}`, class: 'trace-svg', preserveAspectRatio: 'none', role: 'img', 'aria-label': `Network latency during ${s.name}` });
  for (const o of outages(s)) {
    svgRoot.append(svg('rect', { x: x(o.start), y: 14, width: Math.max(2, x(o.end) - x(o.start)), height: TH - 30, class: 'outage' }));
    const label = svg('text', { x: x(o.start) + 4, y: 11, class: 'mark-label down' });
    label.textContent = 'no network';
    svgRoot.append(label);
  }
  let d = '';
  for (let sec = 0; sec <= s.duration; sec += 0.5) {
    const st = stateAt(s, sec);
    d += `${d ? ' L' : 'M'}${x(sec).toFixed(1)} ${y(st.down ? 3000 : st.rtt).toFixed(1)}`;
  }
  svgRoot.append(svg('path', { d, class: 'trace-line' }));
  for (const w of warnTimes()) {
    if (w < 0 || w > s.duration) continue;
    svgRoot.append(svg('line', { x1: x(w), x2: x(w), y1: 14, y2: TH - 16, class: 'warn-line' }));
    const label = svg('text', { x: x(w) - 4, y: 11, class: 'mark-label warn', 'text-anchor': 'end' });
    label.textContent = 'WebPulse warned';
    svgRoot.append(label);
  }
  for (let sec = 0; sec <= s.duration; sec += 10) {
    const label = svg('text', { x: x(sec) + 3, y: TH - 2, class: 'axis' });
    label.textContent = `${sec}s`;
    svgRoot.append(label);
  }
  if (t !== null && t >= 0 && t <= s.duration) svgRoot.append(svg('line', { x1: x(t), x2: x(t), y1: 14, y2: TH - 16, class: 'cursor' }));
  const ph = t !== null && t >= 0 && t <= s.duration ? phaseAt(t) : null;
  traceBox.replaceChildren(
    h(
      'div',
      { class: 'trace-head' },
      h('b', {}, `Network: ${scenario.name}`),
      h('span', { class: 'muted' }, 'line = latency (higher is worse) · red band = no network'),
      ph ? h('span', { class: `phase ${ph.cls}` }, ph.label) : '',
      t !== null && t >= 0 ? h('span', { class: 'clock' }, `${Math.min(t, s.duration).toFixed(0)}s / ${s.duration}s`) : '',
    ),
    svgRoot,
  );
}

// ------------------------------------------------------------------ columns

function setupColumns(): void {
  const run = Date.now().toString(36);
  columns = MODES.map(({ mode, title }) => {
    const session = `${run}-${mode[0]}`;
    const frame = h('iframe', { title: `${title} demo`, src: `/app?embed=1&mode=${mode}&session=${session}` }) as HTMLIFrameElement;
    return { mode, frame, board: h('div', { class: 'board' }), doing: h('div', { class: 'doing' }), session, snap: null, truth: null };
  });
  for (const [i, c] of columns.entries()) {
    c.section = h(
      'section',
      { class: `col col-${c.mode} is-loading`, 'aria-label': MODES[i].title },
      h('header', {}, h('b', {}, MODES[i].title), h('small', {}, MODES[i].sub)),
      c.doing,
      h('div', { class: 'frame-wrap' }, c.frame, h('div', { class: 'frame-loading', role: 'status' }, h('i', { class: 'spinner', 'aria-hidden': 'true' }), 'Starting this app…')),
      h('div', { class: 'board-title' }, 'Scoreboard'),
      c.board,
    );
  }
  grid.replaceChildren(...columns.map((c) => c.section as HTMLElement));
  drawTabs();
  verdict.replaceChildren();
  phase = 'idle';
  setStatus('Ready. Press Run and all three apps start together.');
  // Hold the link in the scenario's starting state while the apps load, so they learn the real baseline.
  fetch('/lab/start', { method: 'POST', body: JSON.stringify({ sessions: columns.map((c) => c.session), scenario: scenario.id, delayMs: 3_600_000 }) }).catch(() =>
    setStatus('Can’t reach the demo server. Start it with `npm start` in your terminal, then reload this page.', true),
  );
  runBtn.removeAttribute('disabled');
  runBtn.textContent = '▶ Run this scenario';
  drawBoards();
}

window.addEventListener('message', (e) => {
  if (e.origin !== location.origin) return;
  const snap = e.data as Snapshot;
  if (snap?.type !== 'metrics') return;
  const col = columns.find((c) => c.session === snap.session);
  if (col) {
    if (!col.snap) col.section?.classList.remove('is-loading');
    col.snap = snap;
  }
});

function lostActions(c: Column): number | null {
  if (!c.truth || !c.snap) return null;
  const got = new Set(c.truth.actions);
  return c.snap.metrics.actionIds.filter((id) => !got.has(id)).length;
}

function leadTime(c: Column): number | null {
  if (!c.snap || c.mode !== 'predictive') return null;
  const firstOutage = outages(scenario)[0];
  if (!firstOutage) return null;
  const dropAt = startAt + firstOutage.start * 1000;
  if (!startAt || Date.now() < dropAt) return null;
  return leadTimeSec(c.snap.transitions, dropAt);
}

interface RowDef {
  label: string;
  help: string;
  value: (c: Column) => number | null;
  fmt: (v: number) => string;
  better: 'high' | 'low';
}

const ROWS: RowDef[] = [
  { label: 'Orders completed', help: 'Deliveries the rider finished in the time', value: (c) => c.snap?.metrics.ordersCompleted ?? null, fmt: String, better: 'high' },
  { label: 'Errors shown', help: 'Error messages the rider had to read', value: (c) => c.snap?.metrics.errorsShown ?? null, fmt: String, better: 'low' },
  { label: 'Stuck on spinners', help: 'Time the rider waited for the app', value: (c) => c.snap?.metrics.blockedMs ?? null, fmt: fmtMs, better: 'low' },
  { label: 'Waiting to sync', help: 'Changes saved on the phone, not yet on the server', value: (c) => c.snap?.outbox ?? null, fmt: String, better: 'low' },
  { label: 'Lost actions', help: 'Actions that never reached the server (checked on the server)', value: lostActions, fmt: String, better: 'low' },
  { label: 'Duplicate payments', help: 'Customers charged twice after a retry (checked on the server)', value: (c) => c.truth?.duplicatePayments ?? null, fmt: String, better: 'low' },
  { label: 'Data over the network', help: 'Uploaded + downloaded through the weak link', value: (c) => (c.truth ? c.truth.bytesIn + c.truth.bytesOut : null), fmt: (v) => `${Math.round(v / 1024)} KB`, better: 'low' },
];

function drawBoards(): void {
  const done = phase === 'done';
  for (const c of columns) {
    const rows = ROWS.map((r) => {
      const v = r.value(c);
      const all = columns.map((x) => r.value(x)).filter((n): n is number => n !== null);
      const best = r.better === 'high' ? Math.max(...all) : Math.min(...all);
      const isBest = done && v !== null && all.length === columns.length && v === best && all.some((n) => n !== best);
      return h('div', { class: `row${isBest ? ' best' : ''}`, title: r.help }, h('span', {}, r.label), h('b', {}, v === null ? '…' : r.fmt(v), isBest ? ' ★' : ''));
    });
    if (c.mode === 'predictive') {
      const lead = leadTime(c);
      rows.push(h('div', { class: `row${lead ? ' best' : ''}`, title: 'How long before the first drop WebPulse raised the alarm' }, h('span', {}, 'Warning before the drop'), h('b', {}, lead === null ? '…' : lead > 0 ? `${lead.toFixed(1)} s ★` : 'none')));
    }
    c.board.replaceChildren(...rows);
    if (phase === 'idle') c.board.prepend(h('p', { class: 'board-hint' }, 'Press “Run this scenario” to fill this in.'));

    // Live caption: what this app is doing right now.
    const s = c.snap;
    let text = phase === 'idle' || phase === 'loading' ? 'Waiting to start' : '';
    let cls = '';
    if (s && (phase === 'running' || phase === 'settling')) {
      if (c.mode === 'baseline') {
        text = s.metrics.errorsShown ? `Rider has seen ${s.metrics.errorsShown} error${s.metrics.errorsShown > 1 ? 's' : ''}` : 'Waiting for the server on every tap';
        cls = s.metrics.errorsShown ? 'bad' : '';
      } else if (s.doing) {
        text = s.doing.text;
        cls = s.doing.kind;
      }
    }
    if (phase === 'done') text = c.mode === 'predictive' ? 'Done. Everything synced.' : 'Done.';
    c.doing.className = `doing ${cls}`;
    c.doing.textContent = text;
  }
}

// ------------------------------------------------------------------ run

async function runAll(): Promise<void> {
  if (busy()) return;
  if (phase === 'done') setupColumns();
  phase = 'loading';
  runBtn.setAttribute('disabled', '');
  drawPicker();
  setStatus('Loading three copies of the app…');
  const t0 = Date.now();
  while (columns.some((c) => !c.snap) && Date.now() - t0 < 15_000) await sleep(200);
  // A few seconds of probes on the starting link, so each app learns what "normal" looks like.
  await sleep(Math.max(0, 4000 - (Date.now() - t0)));

  if (columns.some((c) => !c.snap)) {
    phase = 'idle';
    runBtn.removeAttribute('disabled');
    drawPicker();
    setStatus('The apps didn’t finish loading. Check that `npm start` is running, then reload this page.', true);
    return;
  }
  try {
    const res = await fetch('/lab/start', { method: 'POST', body: JSON.stringify({ sessions: columns.map((c) => c.session), scenario: scenario.id, delayMs: 2500 }) });
    if (!res.ok) throw new Error(String(res.status));
    ({ startAt } = (await res.json()) as { startAt: number });
  } catch {
    phase = 'idle';
    runBtn.removeAttribute('disabled');
    drawPicker();
    setStatus('Can’t reach the demo server. Start it with `npm start`, then press Run again.', true);
    return;
  }
  for (const c of columns) c.frame.contentWindow?.postMessage({ type: 'run', scenario: scenario.id, startAt, autopilot: true }, location.origin);
  phase = 'running';
  setStatus('Running: same rider, same taps, same network in all three apps.');

  const end = startAt + scenario.duration * 1000;
  while (Date.now() < end) {
    drawTrace((Date.now() - startAt) / 1000);
    drawBoards();
    await sleep(250);
  }
  phase = 'settling';
  setStatus('Network restored. Letting saved work sync…');
  const settleEnd = Date.now() + 12_000;
  while (Date.now() < settleEnd && columns.some((c) => (c.snap?.outbox ?? 0) > 0)) {
    drawBoards();
    await sleep(500);
  }
  await sleep(1000);
  for (const c of columns) {
    c.frame.contentWindow?.postMessage({ type: 'stop' }, location.origin);
    try {
      c.truth = (await (await fetch(`/lab/truth?s=${c.session}`)).json()) as Truth;
    } catch {
      c.truth = null;
    }
  }
  await fetch('/lab/stop', { method: 'POST', body: JSON.stringify({ sessions: columns.map((c) => c.session) }) }).catch(() => undefined);
  phase = 'done';
  if (scenario.route) {
    day += 1;
    sessionStorage.setItem('webpulse:day', String(day));
  }
  setStatus('Finished. ★ marks the best result in each row.');
  drawTrace(null);
  drawBoards();
  drawVerdict();
  drawPicker();
  runBtn.removeAttribute('disabled');
  runBtn.textContent = '↻ Run again';
}

function verdictCard(label: string, before: string, after: string): HTMLElement {
  return h('div', { class: 'vcard' }, h('small', {}, label), h('div', {}, h('s', {}, before), ' → ', h('b', {}, after)));
}

function drawVerdict(): void {
  const [b, , p] = columns;
  const pm = p.snap?.metrics;
  const bm = b.snap?.metrics;
  if (!pm || !bm) return;
  const cards: HTMLElement[] = [
    verdictCard('Orders completed', String(bm.ordersCompleted), String(pm.ordersCompleted)),
    verdictCard('Errors shown', String(bm.errorsShown), String(pm.errorsShown)),
    verdictCard('Stuck on spinners', fmtMs(bm.blockedMs), fmtMs(pm.blockedMs)),
  ];
  if (b.truth && p.truth) cards.push(verdictCard('Data over the network', `${Math.round((b.truth.bytesIn + b.truth.bytesOut) / 1024)} KB`, `${Math.round((p.truth.bytesIn + p.truth.bytesOut) / 1024)} KB`));
  const lostB = lostActions(b) ?? 0;
  const dupB = b.truth?.duplicatePayments ?? 0;
  if (lostB) cards.push(verdictCard('Lost actions', String(lostB), String(lostActions(p) ?? 0)));
  if (dupB) cards.push(verdictCard('Duplicate payments', String(dupB), String(p.truth?.duplicatePayments ?? 0)));
  const lead = leadTime(p);
  verdict.replaceChildren(
    h('div', { class: 'verdict-title' }, 'Result: standard app → WebPulse'),
    h('div', { class: 'vcards' }, cards),
    lead
      ? h('p', { class: 'verdict-lead' }, `WebPulse saw the drop coming ${lead.toFixed(1)} s before it happened, and used that time to save work and screens.`)
      : h('p', { class: 'verdict-lead muted' }, scenario.route ? 'No warning on the first trip: this drop gives almost no signal. Run it again: WebPulse now remembers where the network died.' : 'This drop gave almost no warning. WebPulse fell back to its offline mode.'),
  );
}

async function resetMemory(): Promise<void> {
  try {
    localStorage.removeItem('webpulse:device:deadzones');
  } catch {
    // ignore
  }
  day = 1;
  sessionStorage.setItem('webpulse:day', '1');
  drawPicker();
  setupColumns();
}

const legend = h(
  'div',
  { class: 'legend-row' },
  h('span', { class: 'chip chip-green' }, h('i', { class: 'dot' }), 'Healthy'),
  h('span', { class: 'muted' }, 'normal'),
  h('span', { class: 'chip chip-amber' }, h('i', { class: 'dot' }), 'Drop likely'),
  h('span', { class: 'muted' }, 'saving work & screens now'),
  h('span', { class: 'chip chip-red' }, h('i', { class: 'dot' }), 'Drop imminent'),
  h('span', { class: 'muted' }, 'using saved copies'),
  h('span', { class: 'chip chip-offline' }, h('i', { class: 'dot' }), 'Offline'),
  h('span', { class: 'muted' }, 'work queued on the phone'),
);

mount(
  root,
  h(
    'div',
    { class: 'compare' },
    h(
      'header',
      { class: 'topbar' },
      h('a', { class: 'brand', href: '/' }, h('span', { class: 'logo' }), 'WebPulse'),
      h('span', { class: 'muted' }, 'Live comparison'),
      h('nav', {}, h('a', { href: '/app' }, 'Rider app'), h('a', { href: '/results' }, 'Benchmarks'), h('a', { href: 'https://github.com/rajsingh1301/webpulse' }, 'GitHub')),
    ),
    h(
      'section',
      { class: 'explain' },
      h('h1', {}, 'Same rider. Same network. Three apps.'),
      h('p', {}, 'A delivery rider picks up orders, takes a proof photo and collects payment. The exact same taps happen in three versions of the app while the network below gets worse. Watch who keeps working.'),
      h('ol', { class: 'steps' }, h('li', {}, h('b', {}, '1'), 'Pick a network situation'), h('li', {}, h('b', {}, '2'), 'Press Run (80 seconds)'), h('li', {}, h('b', {}, '3'), 'Compare the scoreboards')),
    ),
    picker,
    h('div', { class: 'controls' }, runBtn, status, dayTag, h('button', { class: 'btn small', onclick: () => void resetMemory(), title: 'Forget the dead zones WebPulse has learned' }, 'Reset memory')),
    traceBox,
    legend,
    verdict,
    tabs,
    grid,
  ),
);
drawPicker();
drawTrace(null);
setupColumns();
