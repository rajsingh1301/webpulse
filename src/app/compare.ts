import { outages, SCENARIOS, stateAt, type Scenario } from '../shared/scenarios.ts';
import type { Truth } from '../shared/types.ts';
import { leadTimeSec } from '../shared/metrics.ts';
import type { Transition } from '../sdk/index.ts';
import { smoothPath } from './chart.ts';
import { firstVisit } from './once.ts';
import { fmtMs, h, mount, sleep, svg, topbar } from './dom.ts';
import type { Metrics } from './rider.ts';

type Mode = 'baseline' | 'reactive' | 'predictive';
const MODES: Array<{ mode: Mode; title: string; sub: string }> = [
  { mode: 'baseline', title: 'Standard app', sub: 'Waits for the server' },
  { mode: 'reactive', title: 'Offline-first app', sub: 'Reacts after a failure' },
  { mode: 'predictive', title: 'WebPulse app', sub: 'Prepares before the drop' },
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
const runBtn = h('button', { class: 'btn primary big', onclick: () => void runAll() }, 'Run');
const status = h('div', { class: 'run-status', 'aria-live': 'polite' });
function setStatus(text: string, error = false): void {
  status.textContent = text;
  status.classList.toggle('is-error', error);
}
const dayTag = h('span', { class: 'day-tag' });
const picker = h('div', { class: 'picker', role: 'radiogroup', 'aria-label': 'Network situation' });
const scnDesc = h('p', { class: 'scn-desc' });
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
        s.name,
      ),
    ),
  );
  scnDesc.textContent = scenario.description;
  dayTag.textContent = scenario.route ? `Day ${day}: ${day === 1 ? 'first trip on this route' : 'WebPulse remembers the dead zone'}` : '';
}

function select(s: Scenario): void {
  scenario = s;
  history.replaceState(null, '', `?scenario=${s.id}`);
  drawPicker();
  drawTrace(null, true);
  setupColumns();
}

// ------------------------------------------------------------------ trace chart

const TH = 176;
const PAD = { t: 28, b: 26, l: 80, r: 12 };
const LAT_MIN = 20;
const LAT_MAX = 3000;
const LAT_TICKS = [50, 100, 300, 1000];
let lastTraceT: number | null = null;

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

/** Colour band of the line at time t. */
function levelAt(t: number): 'ok' | 'fade' | 'down' {
  if (outages(scenario).some((o) => t >= o.start && t < o.end)) return 'down';
  const st = stateAt(scenario, t);
  const base = stateAt(scenario, 0);
  return st.rtt > base.rtt * 2.5 || st.loss >= 0.05 ? 'fade' : 'ok';
}

function warnTimes(): number[] {
  const p = columns.find((c) => c.mode === 'predictive')?.snap;
  if (!p || !startAt) return [];
  return p.transitions.filter((tr) => tr.from === 'green' && tr.to !== 'green').map((tr) => (tr.t - startAt) / 1000);
}

function text(attrs: Record<string, string | number>, content: string): SVGElement {
  const el = svg('text', attrs);
  el.textContent = content;
  return el;
}

function drawTrace(t: number | null, reveal = false): void {
  lastTraceT = t;
  const s = scenario;
  const cs = getComputedStyle(traceBox);
  const W = Math.max(300, Math.floor(traceBox.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) || 1000);
  const plotW = W - PAD.l - PAD.r;
  const plotH = TH - PAD.t - PAD.b;
  const bottom = PAD.t + plotH;
  const x = (sec: number) => PAD.l + (sec / s.duration) * plotW;
  const y = (rtt: number) => {
    const v = Math.log10(Math.min(Math.max(rtt, LAT_MIN), LAT_MAX));
    return bottom - ((v - Math.log10(LAT_MIN)) / (Math.log10(LAT_MAX) - Math.log10(LAT_MIN))) * plotH;
  };
  const live = t !== null && t >= 0 && t <= s.duration;
  const tNow = t ?? 0;
  const root = svg('svg', { viewBox: `0 0 ${W} ${TH}`, width: W, height: TH, class: `trace-svg${reveal ? ' reveal' : ''}`, role: 'img', 'aria-label': `Network latency during ${s.name}` });

  // ---- colour stops along x: green healthy, amber getting worse, red no network
  const LEVEL_COLOR = { ok: 'var(--ok-fill)', fade: 'var(--warn-fill)', down: 'var(--bad-fill)' } as const;
  const STEP = 0.5;
  const lineGrad = svg('linearGradient', { id: 'tr-line', gradientUnits: 'userSpaceOnUse', x1: PAD.l, x2: W - PAD.r, y1: 0, y2: 0 });
  let prev: string | null = null;
  for (let sec = 0; sec <= s.duration; sec += STEP) {
    const lv = levelAt(sec);
    if (lv === prev) continue;
    const off = ((x(sec) - PAD.l) / plotW).toFixed(4);
    const color = LEVEL_COLOR[lv];
    if (prev) lineGrad.append(svg('stop', { offset: off, style: `stop-color:${LEVEL_COLOR[prev as keyof typeof LEVEL_COLOR]}` }));
    lineGrad.append(svg('stop', { offset: off, style: `stop-color:${color}` }));
    prev = lv;
  }
  const fade = svg('linearGradient', { id: 'tr-fade', x1: 0, y1: 0, x2: 0, y2: 1 }, svg('stop', { offset: 0, style: 'stop-color:#fff;stop-opacity:1' }), svg('stop', { offset: 1, style: 'stop-color:#fff;stop-opacity:0' }));
  const mask = svg('mask', { id: 'tr-mask', maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: W, height: TH }, svg('rect', { x: 0, y: PAD.t, width: W, height: plotH, fill: 'url(#tr-fade)' }));
  const playedX = live ? x(tNow) : W;
  const clip = svg('clipPath', { id: 'tr-played' }, svg('rect', { x: 0, y: 0, width: playedX, height: TH }));
  root.append(svg('defs', {}, lineGrad, fade, mask, clip));

  // ---- latency scale
  for (const v of LAT_TICKS) {
    root.append(svg('line', { x1: PAD.l, x2: W - PAD.r, y1: y(v), y2: y(v), class: 'grid' }));
    root.append(text({ x: PAD.l - 10, y: y(v) + 4, class: 'axis', 'text-anchor': 'end' }, v >= 1000 ? `${v / 1000} s` : `${v} ms`));
  }
  // No network = latency off the chart: the top row of the scale.
  const yDown = y(LAT_MAX);
  root.append(svg('line', { x1: PAD.l, x2: W - PAD.r, y1: yDown, y2: yDown, class: 'grid grid-down' }));
  root.append(text({ x: PAD.l - 10, y: yDown + 4, class: 'axis axis-down', 'text-anchor': 'end' }, 'No network'));
  root.append(svg('line', { x1: PAD.l, x2: W - PAD.r, y1: bottom, y2: bottom, class: 'baseline' }));
  const every = plotW < 480 ? 20 : 10;
  for (let sec = 0; sec <= s.duration; sec += every) {
    const anchor = sec === 0 ? 'start' : sec >= s.duration ? 'end' : 'middle';
    root.append(text({ x: x(sec), y: TH - 6, class: 'axis', 'text-anchor': anchor }, `${sec} s`));
  }

  // ---- the latency curve; while the network is down it runs along the "No network" row
  const run: Array<[number, number]> = [];
  for (let sec = 0; sec <= s.duration + 1e-9; sec += STEP) run.push([x(sec), levelAt(sec) === 'down' ? yDown : y(stateAt(s, sec).rtt)]);
  const runs = [run];
  const series = () => {
    const g = svg('g', {});
    for (const r of runs) {
      const d = smoothPath(r);
      if (!d) continue;
      g.append(svg('path', { d: `${d} L${r[r.length - 1][0].toFixed(1)} ${bottom} L${r[0][0].toFixed(1)} ${bottom} Z`, class: 'tr-area', fill: 'url(#tr-line)', mask: 'url(#tr-mask)' }));
      // One pen sweeping left to right: each segment starts and lasts by where it sits in time.
      const from = (r[0][0] - PAD.l) / plotW;
      const span = Math.max(0.05, (r[r.length - 1][0] - r[0][0]) / plotW);
      g.append(svg('path', { d, class: 'tr-line', stroke: 'url(#tr-line)', pathLength: 1, style: `animation-delay:${(from * 1.4).toFixed(2)}s;animation-duration:${(span * 1.4).toFixed(2)}s` }));
    }
    return g;
  };
  if (live) {
    // Played part at full strength, the rest of the trace faded.
    const ahead = series();
    ahead.setAttribute('class', 'tr-ahead');
    const played = series();
    played.setAttribute('clip-path', 'url(#tr-played)');
    root.append(ahead, played);
  } else {
    root.append(series());
  }

  // ---- when WebPulse raised the alarm
  for (const w of warnTimes()) {
    if (w < 0 || w > s.duration) continue;
    const wx = x(w);
    const label = 'WebPulse warned';
    const pw = label.length * 6.4 + 16;
    const px = Math.min(Math.max(wx - pw / 2, PAD.l), W - PAD.r - pw);
    root.append(svg('line', { x1: wx, x2: wx, y1: PAD.t - 4, y2: bottom, class: 'warn-line' }));
    root.append(svg('rect', { x: px, y: 2, width: pw, height: 20, rx: 10, class: 'warn-pill' }));
    root.append(text({ x: px + pw / 2, y: 16, class: 'warn-text', 'text-anchor': 'middle' }, label));
  }

  // ---- now
  if (live) {
    const cx = x(tNow);
    root.append(svg('line', { x1: cx, x2: cx, y1: PAD.t, y2: bottom, class: 'cursor' }));
    const down = levelAt(tNow) === 'down';
    root.append(svg('circle', { cx, cy: down ? yDown : y(stateAt(s, tNow).rtt), r: 5, class: `cursor-dot${down ? ' down' : ''}` }));
  }

  const ph = live ? phaseAt(tNow) : null;
  traceBox.replaceChildren(
    h(
      'div',
      { class: 'trace-head' },
      h('b', {}, 'Latency'),
      h('span', { class: 'trace-legend', 'aria-hidden': 'true' }, h('span', {}, h('i', { class: 'sw-ok' }), 'Healthy'), h('span', {}, h('i', { class: 'sw-fade' }), 'Getting worse'), h('span', {}, h('i', { class: 'sw-down' }), 'No network')),
      ph ? h('span', { class: `phase ${ph.cls}` }, ph.label) : '',
      t !== null && t >= 0 ? h('span', { class: 'clock' }, `${Math.min(t, s.duration).toFixed(0)} s / ${s.duration} s`) : '',
    ),
    root,
  );
}

window.addEventListener('resize', () => drawTrace(lastTraceT));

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
      h('div', { class: 'frame-wrap' }, c.frame, h('div', { class: 'frame-loading', role: 'status' }, h('i', { class: 'spinner', 'aria-hidden': 'true' }), 'Starting…')),
      c.board,
    );
  }
  grid.replaceChildren(...columns.map((c) => c.section as HTMLElement));
  drawTabs();
  verdict.replaceChildren();
  phase = 'idle';
  setStatus('All three apps start together. Takes 80 s.');
  // Hold the link in the scenario's starting state while the apps load, so they learn the real baseline.
  fetch('/lab/start', { method: 'POST', body: JSON.stringify({ sessions: columns.map((c) => c.session), scenario: scenario.id, delayMs: 3_600_000 }) }).catch(() =>
    setStatus('Can’t reach the demo server. Run `npm start`, then reload.', true),
  );
  runBtn.removeAttribute('disabled');
  runBtn.textContent = 'Run';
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

interface TileDef {
  label: string;
  help: string;
  value: (c: Column) => number | null;
  fmt: (v: number) => string;
  better: 'high' | 'low';
}

/** The three numbers a viewer needs; the rest is in the result summary after the run. */
const TILES: TileDef[] = [
  { label: 'Orders', help: 'Deliveries the rider finished', value: (c) => c.snap?.metrics.ordersCompleted ?? null, fmt: String, better: 'high' },
  { label: 'Errors', help: 'Error messages the rider had to read', value: (c) => c.snap?.metrics.errorsShown ?? null, fmt: String, better: 'low' },
  { label: 'Waiting', help: 'Time the rider was stuck on a spinner', value: (c) => c.snap?.metrics.blockedMs ?? null, fmt: fmtMs, better: 'low' },
];

function drawBoards(): void {
  const done = phase === 'done';
  for (const c of columns) {
    const tiles = TILES.map((r) => {
      const v = r.value(c);
      const all = columns.map((x) => r.value(x)).filter((n): n is number => n !== null);
      const best = r.better === 'high' ? Math.max(...all) : Math.min(...all);
      const isBest = done && v !== null && all.length === columns.length && v === best && all.some((n) => n !== best);
      return h('div', { class: `tile${isBest ? ' best' : ''}`, title: r.help }, h('b', {}, v === null ? '–' : r.fmt(v)), h('span', {}, r.label));
    });
    if (c.mode === 'predictive') {
      const lead = leadTime(c);
      tiles.push(h('div', { class: `tile${lead ? ' best' : ''}`, title: 'How long before the first drop WebPulse warned' }, h('b', {}, lead === null ? '–' : lead > 0 ? `${lead.toFixed(1)}s` : 'none'), h('span', {}, 'Warned')));
    }
    // Lost actions and double charges are checked on the server after the run; shown only if they happened.
    const lost = lostActions(c) ?? 0;
    const dup = c.truth?.duplicatePayments ?? 0;
    c.board.replaceChildren(
      h('div', { class: `tiles${tiles.length === 4 ? ' four' : ''}` }, tiles),
      lost ? h('p', { class: 'board-alert' }, `${lost} action${lost > 1 ? 's' : ''} never reached the server`) : '',
      dup ? h('p', { class: 'board-alert' }, `${dup} customer${dup > 1 ? 's' : ''} charged twice`) : '',
    );

    // Live caption: what this app is doing right now.
    const s = c.snap;
    let text = phase === 'idle' || phase === 'loading' ? 'Not started' : '';
    let cls = '';
    if (s && (phase === 'running' || phase === 'settling')) {
      if (c.mode === 'baseline') {
        text = s.metrics.errorsShown ? `${s.metrics.errorsShown} error${s.metrics.errorsShown > 1 ? 's' : ''} shown` : 'Waiting for the server';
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
  setStatus('Loading the apps…');
  const t0 = Date.now();
  while (columns.some((c) => !c.snap) && Date.now() - t0 < 15_000) await sleep(200);
  // A few seconds of probes on the starting link, so each app learns what "normal" looks like.
  await sleep(Math.max(0, 4000 - (Date.now() - t0)));

  if (columns.some((c) => !c.snap)) {
    phase = 'idle';
    runBtn.removeAttribute('disabled');
    drawPicker();
    setStatus('The apps didn’t load. Check `npm start` is running, then reload.', true);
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
    setStatus('Can’t reach the demo server. Run `npm start`, then press Run.', true);
    return;
  }
  for (const c of columns) c.frame.contentWindow?.postMessage({ type: 'run', scenario: scenario.id, startAt, autopilot: true }, location.origin);
  phase = 'running';
  setStatus('Running. Same taps, same network in all three.');

  const end = startAt + scenario.duration * 1000;
  while (Date.now() < end) {
    drawTrace((Date.now() - startAt) / 1000);
    drawBoards();
    await sleep(250);
  }
  phase = 'settling';
  setStatus('Network back. Syncing saved work…');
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
  setStatus('Done. Green marks the best result.');
  drawTrace(null);
  drawBoards();
  drawVerdict();
  drawPicker();
  runBtn.removeAttribute('disabled');
  runBtn.textContent = 'Run again';
}

function verdictCard(label: string, before: string, after: string): HTMLElement {
  return h('div', { class: 'vcard' }, h('small', {}, label), h('div', {}, h('s', {}, before), ' ', h('b', {}, after)));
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
    h('h2', { class: 'verdict-title' }, 'Standard app vs WebPulse'),
    h('div', { class: 'vcards' }, cards),
    lead
      ? h('p', { class: 'verdict-lead' }, `Warned ${lead.toFixed(1)} s before the drop.`)
      : h('p', { class: 'verdict-lead muted' }, scenario.route ? 'No warning on the first trip. Run it again: WebPulse now remembers this spot.' : 'No warning before this drop. WebPulse fell back to offline mode.'),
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

mount(
  root,
  h(
    'div',
    { class: 'page compare' },
    topbar('/compare'),
    h(
      'section',
      { class: 'explain' },
      h('h1', {}, 'Same rider, same network, three apps.'),
      h('p', {}, 'Pick a network and run it. Watch which app keeps working.'),
    ),
    picker,
    scnDesc,
    h('div', { class: 'controls' }, runBtn, status, dayTag, h('button', { class: 'btn small', onclick: () => void resetMemory(), title: 'Forget the dead zones WebPulse has learned' }, 'Reset memory')),
    traceBox,
    verdict,
    tabs,
    grid,
  ),
);
drawPicker();
// The trace draws itself in on the first visit of the session only.
drawTrace(null, firstVisit('compare'));
setupColumns();
