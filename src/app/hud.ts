import type { HistoryPoint, PulseState, WebPulse } from '../sdk/index.ts';
import { fmtKb, h, svg } from './dom.ts';

export const LEVEL_TEXT = {
  green: 'Healthy',
  amber: 'Drop likely',
  red: 'Drop imminent',
  offline: 'Offline',
} as const;

/** Live "network weather" panel for a WebPulse instance. */
export function createHud(pulse: WebPulse, opts: { compact?: boolean } = {}): HTMLElement {
  const root = h('section', { class: `hud${opts.compact ? ' hud-compact' : ''}`, 'aria-label': 'WebPulse network forecast' });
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
      ? h('span', { class: 'hud-risk' }, h('b', {}, `${risk}%`), s.level === 'green' ? ' drop risk · low' : ' drop risk')
      : h('span', { class: 'hud-risk muted' }, 'reactive: no forecast'),
    f?.etaSec ? h('span', { class: 'hud-eta' }, `~${f.etaSec}s to drop`) : null,
  );
  const reason = predictive && f && f.reasons.length && s.level !== 'green' ? h('div', { class: 'hud-reason' }, f.reasons.slice(0, 2).join(' · ')) : null;
  const stats = h(
    'div',
    { class: 'hud-stats' },
    stat('Queued writes', String(s.outbox.size)),
    stat('Saved screens', String(s.cacheEntries)),
    stat('Data saved', fmtKb(s.bytesSaved)),
    stat('Dead zones', String(s.deadZones)),
  );
  const ledger = h(
    'ol',
    { class: 'hud-ledger' },
    s.ledger.slice(0, compact ? 4 : 9).map((e) => h('li', { class: `lg lg-${e.kind}` }, h('time', {}, ago(e.t)), e.text)),
  );
  root.replaceChildren(head, reason ?? '', chart(s.history, predictive), stats, ledger);
}

function stat(label: string, value: string): HTMLElement {
  return h('div', { class: 'stat' }, h('b', {}, value), h('span', {}, label));
}

function ago(t: number): string {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m`;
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
