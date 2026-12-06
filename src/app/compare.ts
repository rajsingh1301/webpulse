import { outages, SCENARIOS, stateAt, type Scenario } from '../shared/scenarios.ts';
import type { Truth } from '../shared/types.ts';
import { leadTimeSec } from '../shared/metrics.ts';
import type { Transition } from '../sdk/index.ts';
import { fmtMs, h, mount, sleep, svg } from './dom.ts';
import type { Metrics } from './rider.ts';

type Mode = 'baseline' | 'reactive' | 'predictive';
const MODES: Array<{ mode: Mode; title: string; sub: string }> = [
  { mode: 'baseline', title: 'Standard app', sub: 'Waits for the server, shows errors' },
  { mode: 'reactive', title: 'Offline-first', sub: 'Queues & caches, reacts after failure' },
  { mode: 'predictive', title: 'WebPulse', sub: 'Predicts the drop and acts first' },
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
  finished: boolean;
}

interface Column {
  mode: Mode;
  frame: HTMLIFrameElement;
  board: HTMLElement;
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
const runBtn = h('button', { class: 'btn primary', onclick: () => void runAll() }, '▶ Run scenario');
const dayTag = h('span', { class: 'day-tag' });
const picker = h('div', { class: 'picker' });

function drawPicker(): void {
  picker.replaceChildren(
    ...SCENARIOS.map((s) =>
      h('button', { class: `scn${s.id === scenario.id ? ' active' : ''}`, disabled: phase === 'running' || phase === 'loading' || phase === 'settling', onclick: () => select(s) }, h('b', {}, s.name), h('small', {}, s.description)),
    ),
  );
  dayTag.textContent = scenario.route ? `Commute day ${day}` : '';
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
const TH = 120;
function drawTrace(t: number | null): void {
  const s = scenario;
  const x = (sec: number) => (sec / s.duration) * TW;
  const y = (rtt: number) => {
    const v = Math.log10(Math.min(Math.max(rtt, 20), 3000));
    return TH - 14 - ((v - Math.log10(20)) / (Math.log10(3000) - Math.log10(20))) * (TH - 24);
  };
  const root = svg('svg', { viewBox: `0 0 ${TW} ${TH}`, class: 'trace-svg', preserveAspectRatio: 'none', role: 'img', 'aria-label': `Network latency during ${s.name}` });
  for (const o of outages(s)) {
    root.append(svg('rect', { x: x(o.start), y: 0, width: x(o.end) - x(o.start), height: TH - 12, class: 'outage' }));
  }
  let d = '';
  for (let sec = 0; sec <= s.duration; sec += 0.5) {
    const st = stateAt(s, sec);
    d += `${d ? ' L' : 'M'}${x(sec).toFixed(1)} ${y(st.down ? 3000 : st.rtt).toFixed(1)}`;
  }
  root.append(svg('path', { d, class: 'trace-line' }));
  for (let sec = 0; sec <= s.duration; sec += 10) {
    const label = svg('text', { x: x(sec) + 3, y: TH - 1, class: 'axis' });
    label.textContent = `${sec}s`;
    root.append(label);
  }
  if (t !== null && t >= 0 && t <= s.duration) root.append(svg('line', { x1: x(t), x2: x(t), y1: 0, y2: TH - 12, class: 'cursor' }));
  traceBox.replaceChildren(
    h('div', { class: 'trace-head' }, h('b', {}, scenario.name), h('span', { class: 'muted' }, 'Latency (log scale) · shaded = no network'), t !== null && t >= 0 ? h('span', { class: 'clock' }, `${Math.min(t, s.duration).toFixed(0)}s / ${s.duration}s`) : ''),
    root,
  );
}

// ------------------------------------------------------------------ columns

function setupColumns(): void {
  const run = Date.now().toString(36);
  columns = MODES.map(({ mode, title }) => {
    const session = `${run}-${mode[0]}`;
    const frame = h('iframe', { title: `${title} demo app`, src: `/app?embed=1&mode=${mode}&session=${session}` }) as HTMLIFrameElement;
    const board = h('div', { class: 'board' });
    return { mode, frame, board, session, snap: null, truth: null };
  });
  grid.replaceChildren(
    ...columns.map((c, i) =>
      h('section', { class: `col col-${c.mode}` }, h('header', {}, h('b', {}, MODES[i].title), h('small', {}, MODES[i].sub)), c.frame, c.board),
    ),
  );
  verdict.replaceChildren();
  phase = 'idle';
  // Hold the link in the scenario's starting state while the apps load, so they learn the real baseline.
  void fetch('/lab/start', { method: 'POST', body: JSON.stringify({ sessions: columns.map((c) => c.session), scenario: scenario.id, delayMs: 3_600_000 }) });
  runBtn.removeAttribute('disabled');
  drawBoards();
}

window.addEventListener('message', (e) => {
  if (e.origin !== location.origin) return;
  const snap = e.data as Snapshot;
  if (snap?.type !== 'metrics') return;
  const col = columns.find((c) => c.session === snap.session);
  if (col) col.snap = snap;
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
  if (Date.now() < dropAt) return null;
  return leadTimeSec(c.snap.transitions, dropAt);
}

function drawBoards(): void {
  for (const c of columns) {
    const m = c.snap?.metrics;
    const lost = lostActions(c);
    const lead = leadTime(c);
    const row = (label: string, value: string, cls = '') => h('div', { class: `row ${cls}` }, h('span', {}, label), h('b', {}, value));
    c.board.replaceChildren(
      row('Orders completed', m ? String(m.ordersCompleted) : '–'),
      row('Errors shown to rider', m ? String(m.errorsShown) : '–', m && m.errorsShown > 0 ? 'bad' : 'good'),
      row('Time stuck on spinners', m ? fmtMs(m.blockedMs) : '–'),
      row('Waiting to sync', c.snap ? String(c.snap.outbox) : '–'),
      row('Lost actions', lost === null ? (phase === 'done' ? '0' : '…') : String(lost), lost ? 'bad' : lost === 0 ? 'good' : ''),
      row('Duplicate payments', c.truth ? String(c.truth.duplicatePayments) : '…', c.truth?.duplicatePayments ? 'bad' : c.truth ? 'good' : ''),
      row('Uploaded over the air', c.truth ? `${Math.round(c.truth.bytesIn / 1024)} KB` : '…'),
      c.mode === 'predictive' ? row('Warning before 1st drop', lead === null ? '…' : lead > 0 ? `${lead.toFixed(1)} s` : 'none', lead ? 'good' : '') : '',
    );
  }
}

// ------------------------------------------------------------------ run

async function runAll(): Promise<void> {
  if (phase === 'running' || phase === 'loading' || phase === 'settling') return;
  if (phase === 'done') setupColumns();
  phase = 'loading';
  runBtn.setAttribute('disabled', '');
  drawPicker();
  verdict.replaceChildren(h('span', { class: 'muted' }, 'Loading three copies of the app…'));
  // Wait until every app reports in.
  const t0 = Date.now();
  while (columns.some((c) => !c.snap) && Date.now() - t0 < 15_000) await sleep(200);
  // A few seconds of probes on the starting link.
  await sleep(Math.max(0, 4000 - (Date.now() - t0)));

  const res = await fetch('/lab/start', { method: 'POST', body: JSON.stringify({ sessions: columns.map((c) => c.session), scenario: scenario.id, delayMs: 2500 }) });
  ({ startAt } = (await res.json()) as { startAt: number });
  for (const c of columns) c.frame.contentWindow?.postMessage({ type: 'run', scenario: scenario.id, startAt, autopilot: true }, location.origin);
  phase = 'running';
  verdict.replaceChildren(h('span', { class: 'muted' }, 'Same rider, same taps, same network. Watch the three apps.'));

  const end = startAt + scenario.duration * 1000;
  while (Date.now() < end) {
    drawTrace((Date.now() - startAt) / 1000);
    drawBoards();
    await sleep(250);
  }
  phase = 'settling';
  verdict.replaceChildren(h('span', { class: 'muted' }, 'Network restored. Letting queued writes sync…'));
  const settleEnd = Date.now() + 12_000;
  while (Date.now() < settleEnd && columns.some((c) => (c.snap?.outbox ?? 0) > 0)) {
    drawBoards();
    await sleep(500);
  }
  await sleep(1000);
  for (const c of columns) {
    c.frame.contentWindow?.postMessage({ type: 'stop' }, location.origin);
    c.truth = (await (await fetch(`/lab/truth?s=${c.session}`)).json()) as Truth;
  }
  await fetch('/lab/stop', { method: 'POST', body: JSON.stringify({ sessions: columns.map((c) => c.session) }) });
  phase = 'done';
  if (scenario.route) {
    day += 1;
    sessionStorage.setItem('webpulse:day', String(day));
  }
  drawTrace(null);
  drawBoards();
  drawVerdict();
  drawPicker();
  runBtn.removeAttribute('disabled');
  runBtn.textContent = '↻ Run again';
}

function drawVerdict(): void {
  const [b, r, p] = columns;
  const items: HTMLElement[] = [];
  const pm = p.snap?.metrics;
  const bm = b.snap?.metrics;
  const rm = r.snap?.metrics;
  if (pm && bm) {
    items.push(h('li', {}, h('b', {}, `${bm.ordersCompleted} → ${pm.ordersCompleted}`), ' orders completed'));
    items.push(h('li', {}, h('b', {}, `${bm.errorsShown} → ${pm.errorsShown}`), ' errors shown to the rider'));
    items.push(h('li', {}, h('b', {}, `${fmtMs(bm.blockedMs)} → ${fmtMs(pm.blockedMs)}`), ' stuck on spinners'));
    const lostB = lostActions(b) ?? 0;
    const dupB = b.truth?.duplicatePayments ?? 0;
    if (lostB) items.push(h('li', {}, h('b', {}, `${lostB} → ${lostActions(p) ?? 0}`), ' lost actions'));
    if (dupB) items.push(h('li', {}, h('b', {}, `${dupB} → ${p.truth?.duplicatePayments ?? 0}`), ' duplicate payments'));
    if (b.truth && p.truth) items.push(h('li', {}, h('b', {}, `${Math.round(b.truth.bytesIn / 1024)} → ${Math.round(p.truth.bytesIn / 1024)} KB`), ' uploaded'));
  }
  if (pm && rm) {
    const lead = leadTime(p);
    if (lead) items.push(h('li', {}, 'Predicted the first drop ', h('b', {}, `${lead.toFixed(1)} s`), ' before it happened'));
  }
  verdict.replaceChildren(h('b', { class: 'verdict-title' }, 'Standard → WebPulse'), h('ul', {}, items));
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
    picker,
    h('div', { class: 'controls' }, runBtn, dayTag, h('button', { class: 'btn small', onclick: () => void resetMemory(), title: 'Forget learned dead zones' }, 'Reset dead-zone memory')),
    traceBox,
    verdict,
    grid,
  ),
);
drawPicker();
drawTrace(null);
setupColumns();
