import type { HistoryPoint, PulseState, WebPulse } from '../sdk/index.ts';
import { fmtKb, h, svg } from './dom.ts';

export const LEVEL_TEXT = {
  green: 'Healthy',
  amber: 'Drop likely',
  red: 'Drop imminent',
  offline: 'Offline',
} as const;

const LEVEL_HELP = {
  green: 'All normal. Full quality.',
  amber: 'Signal fading. Saving work and screens now.',
  red: 'Drop in seconds. Using saved copies.',
  offline: 'No network. Work is saved and will sync.',
} as const;

/** Live "network weather" panel for a WebPulse instance. */
export function createHud(pulse: WebPulse, opts: { compact?: boolean } = {}): HTMLElement {
  const root = h('section', { class: `hud${opts.compact ? ' hud-compact' : ''}`, 'aria-label': 'WebPulse network forecast', 'aria-live': 'polite' });
  let queued = false;
  const render = () => {
    queued = false;
    draw(root, pulse.getState(), !!opts.compact);
  };
  pulse.subscribe(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(render);
  });
  render();
  return root;
}

function draw(root: HTMLElement, s: PulseState, compact: boolean): void {
  const f = s.forecast;
  const risk = f ? Math.round(f.risk * 100) : 0;
  const predictive = s.mode === 'predictive';
  const head = h(
    'div',
    { class: 'hud-head' },
    h('span', { class: `chip chip-${s.level}` }, h('i', { class: 'dot' }), LEVEL_TEXT[s.level]),
    predictive
      ? h('span', { class: 'hud-risk', title: 'Chance the connection drops in the next 15 seconds' }, 'Drop risk ', h('b', {}, s.level === 'green' ? 'low' : `${risk}%`), s.level === 'green' ? ` (${risk}%)` : '')
      : h('span', { class: 'hud-risk muted' }, 'No forecast'),
    f?.etaSec ? h('span', { class: 'hud-eta' }, `in ~${f.etaSec} s`) : null,
  );
  const help = h('p', { class: 'hud-help' }, predictive || s.level === 'offline' ? LEVEL_HELP[s.level] : 'Reacts only after a request fails.');
  const reason = predictive && f && f.reasons.length && s.level !== 'green' ? h('p', { class: 'hud-reason' }, `Why: ${f.reasons.slice(0, 2).join(', ')}`) : null;
  const sync = s.sync[0];
  const stats = h(
    'div',
    { class: 'hud-stats' },
    stat('To sync', String(s.outbox.size), 'Changes saved on the phone, sent when the network allows'),
    stat('Saved screens', String(s.cacheEntries), 'Screens and images that open without network'),
    stat('Data saved', fmtKb(s.bytesSaved), 'Bytes not sent thanks to compression and smaller photos'),
    sync ? stat('Order checks', sync.everyMs === null ? 'paused' : `${Math.round(sync.everyMs / 1000)} s`, 'How often new orders are checked right now') : stat('Dead zones', String(s.deadZones), 'Places where the network died before'),
  );
  const ledger = h(
    'ol',
    { class: 'hud-ledger', 'aria-label': 'What WebPulse did' },
    s.ledger.slice(0, 8).map((e) => h('li', { class: `lg lg-${e.kind}` }, h('span', { class: 'lg-text' }, e.text), h('time', {}, ago(e.t)))),
  );
  const chartLabel = h('div', { class: 'hud-label' }, h('span', {}, 'Last minute'), predictive ? h('span', { class: 'legend' }, h('i', { class: 'lg-rtt' }), 'latency', h('i', { class: 'lg-risk' }), 'drop risk') : '');
  if (compact) {
    // Under each phone on Compare: status and the last minute only. The column's "Now:" line
    // already shows the latest action, so the stats and the action log are left out here.
    root.replaceChildren(head, chartLabel, chart(s.history, predictive));
    return;
  }
  root.replaceChildren(
    head,
    help,
    reason ?? '',
    chartLabel,
    chart(s.history, predictive),
    stats,
    s.ledger.length ? h('div', { class: 'hud-label' }, h('span', {}, 'What it did')) : '',
    ledger,
  );
}

function stat(label: string, value: string, title: string): HTMLElement {
  return h('div', { class: 'stat', title }, h('b', {}, value), h('span', {}, label));
}

function ago(t: number): string {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min`;
}

const W = 320;
const H = 70;

function chart(points: HistoryPoint[], predictive: boolean): SVGElement {
  const pts = points.slice(-60);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'hud-chart', preserveAspectRatio: 'none', role: 'img', 'aria-label': 'Latency and drop risk over the last minute' });
  if (pts.length < 2) return root;
  const x = (i: number) => (i / (pts.length - 1)) * W;
  // Latency on a log scale: 20 ms .. 3 s
  const y = (rtt: number) => {
    const v = Math.log10(Math.min(Math.max(rtt, 20), 3000));
    return H - ((v - Math.log10(20)) / (Math.log10(3000) - Math.log10(20))) * (H - 6) - 3;
  };
  if (predictive) {
    let area = `M0 ${H}`;
    pts.forEach((p, i) => (area += ` L${x(i).toFixed(1)} ${(H - p.risk * (H - 4)).toFixed(1)}`));
    area += ` L${W} ${H} Z`;
    root.append(svg('path', { d: area, class: 'risk-area' }));
  }
  let line = '';
  pts.forEach((p, i) => {
    const yy = y(p.rtt ?? 3000);
    line += `${line ? ' L' : 'M'}${x(i).toFixed(1)} ${yy.toFixed(1)}`;
  });
  root.append(svg('path', { d: line, class: 'rtt-line' }));
  pts.forEach((p, i) => {
    if (p.rtt === null) root.append(svg('rect', { x: (x(i) - 1.5).toFixed(1), y: 0, width: 3, height: H, class: 'timeout-tick' }));
  });
  return root;
}
