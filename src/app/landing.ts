/**
 * Landing page: the hero signal chart, copy buttons, the one-time reveals and the GitHub star count.
 * Kept free of dom.ts so this bundle stays small (nav.js is loaded separately).
 */
import { getScenario, outages, stateAt } from '../shared/scenarios.ts';
import { smoothPath } from './chart.ts';
import { firstVisit, prefersReducedMotion } from './once.ts';
import { themeButton } from './theme.ts';

themeButton(document.querySelector<HTMLButtonElement>('.topbar .theme-btn'));

// Intro motion plays once per session; coming back shows the page finished (no redraw flicker).
const animate = firstVisit('landing') && !prefersReducedMotion();

// ------------------------------------------------------------------ hero chart

/** Warning WebPulse gave before the first drop in the Metro tunnel run (bench/results/latest.md). */
const WARN_LEAD_SEC = 15.8;
const SVG_NS = 'http://www.w3.org/2000/svg';

function el(tag: string, attrs: Record<string, string | number> = {}, text?: string): SVGElement {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Signal quality 0..1 from latency (log scale, 20 ms = best, 3 s = worst); 0 when there is no network. */
function quality(rtt: number): number {
  const v = Math.log10(Math.min(Math.max(rtt, 20), 3000));
  return 1 - (v - Math.log10(20)) / (Math.log10(3000) - Math.log10(20));
}

function pill(x: number, y: number, label: string, cls: string, maxX: number, minX: number): SVGElement {
  const w = label.length * 6.6 + 20;
  const px = Math.min(Math.max(x - w / 2, minX), maxX - w);
  const g = el('g', { class: cls });
  g.append(el('rect', { x: px, y, width: w, height: 24, rx: 12 }), el('text', { x: px + w / 2, y: y + 16, 'text-anchor': 'middle' }, label));
  return g;
}

function drawHeroChart(box: HTMLElement, intro: boolean): void {
  const s = getScenario('metro-tunnel');
  const drop = s ? outages(s)[0] : undefined;
  if (!s || !drop) return;
  const W = Math.max(280, Math.floor(box.clientWidth));
  const H = W < 480 ? 220 : 260;
  const PAD = { t: 40, r: 8, b: 30, l: W < 480 ? 44 : 56 };
  const plotW = W - PAD.l - PAD.r;
  const plotH = H - PAD.t - PAD.b;
  const bottom = PAD.t + plotH;
  const x = (sec: number) => PAD.l + (sec / s.duration) * plotW;
  const y = (q: number) => PAD.t + (1 - q) * plotH;
  const warnAt = drop.start - WARN_LEAD_SEC;
  const down = (t: number) => t >= drop.start && t < drop.end;
  const q = (t: number) => (down(t) ? 0 : quality(stateAt(s, t).rtt));
  const band = (t: number) => (down(t) ? 'off' : t >= warnAt && t < drop.start ? 'prep' : 'stable');
  const COLOR = { stable: 'var(--ok-fill)', prep: 'var(--warn-fill)', off: 'var(--bad-fill)' } as const;

  const root = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: `hz${intro ? ' is-intro' : ''}`, 'aria-hidden': 'true' });

  // Colour along time: stable, then preparing from the warning, then offline.
  const grad = el('linearGradient', { id: 'hz-line', gradientUnits: 'userSpaceOnUse', x1: PAD.l, x2: W - PAD.r, y1: 0, y2: 0 });
  let prev: keyof typeof COLOR | null = null;
  for (let t = 0; t <= s.duration; t += 0.25) {
    const b = band(t);
    if (b === prev) continue;
    const off = ((x(t) - PAD.l) / plotW).toFixed(4);
    if (prev) grad.append(el('stop', { offset: off, style: `stop-color:${COLOR[prev]}` }));
    grad.append(el('stop', { offset: off, style: `stop-color:${COLOR[b]}` }));
    prev = b;
  }
  const fade = el('linearGradient', { id: 'hz-fade', x1: 0, y1: 0, x2: 0, y2: 1 });
  fade.append(el('stop', { offset: 0, style: 'stop-color:#fff;stop-opacity:1' }), el('stop', { offset: 1, style: 'stop-color:#fff;stop-opacity:0' }));
  const mask = el('mask', { id: 'hz-mask', maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: W, height: H });
  mask.append(el('rect', { x: 0, y: PAD.t, width: W, height: plotH, fill: 'url(#hz-fade)' }));
  const defs = el('defs');
  defs.append(grad, fade, mask);
  root.append(defs);

  // Scale: "Signal quality" from strong (top) to none (bottom), time along the bottom.
  root.append(el('text', { x: 0, y: 14, class: 'hz-title' }, 'Signal quality'));
  for (const [v, label] of [[1, 'Strong'], [0.5, ''], [0, 'None']] as const) {
    root.append(el('line', { x1: PAD.l, x2: W - PAD.r, y1: y(v), y2: y(v), class: v === 0 ? 'hz-base' : 'hz-grid' }));
    if (label) root.append(el('text', { x: PAD.l - 10, y: y(v) + 4, class: 'hz-axis', 'text-anchor': 'end' }, label));
  }
  const every = plotW < 360 ? 40 : 20;
  for (let t = 0; t <= s.duration; t += every) {
    root.append(el('text', { x: x(t), y: H - 8, class: 'hz-axis', 'text-anchor': t === 0 ? 'start' : t >= s.duration ? 'end' : 'middle' }, `${t} s`));
  }

  // Offline zone.
  const zone = el('g', { class: 'hz-zone' });
  zone.append(el('rect', { x: x(drop.start), y: PAD.t, width: x(drop.end) - x(drop.start), height: plotH, rx: 10 }));
  zone.append(pill((x(drop.start) + x(drop.end)) / 2, PAD.t + 10, `No network · ${Math.round(drop.end - drop.start)} s`, 'hz-pill-off', W - PAD.r, PAD.l));
  root.append(zone);

  // The signal line, with a soft fill under it.
  const pts: Array<[number, number]> = [];
  for (let t = 0; t <= s.duration + 1e-9; t += 0.5) pts.push([x(t), y(q(t))]);
  const d = smoothPath(pts);
  root.append(el('path', { d: `${d} L${x(s.duration)} ${bottom} L${x(0)} ${bottom} Z`, class: 'hz-area', fill: 'url(#hz-line)', mask: 'url(#hz-mask)' }));
  root.append(el('path', { d, class: 'hz-line', stroke: 'url(#hz-line)', pathLength: 1 }));

  // The moment WebPulse warns.
  const mx = x(warnAt);
  const my = y(q(warnAt));
  const mark = el('g', { class: 'hz-mark' });
  mark.append(
    el('line', { x1: mx, x2: mx, y1: PAD.t, y2: bottom, class: 'hz-mark-line' }),
    el('circle', { cx: mx, cy: my, r: 6, class: 'hz-pulse' }),
    el('circle', { cx: mx, cy: my, r: 6, class: 'hz-dot' }),
    pill(mx, PAD.t - 34, 'WebPulse warns', 'hz-pill-warn', W - PAD.r, 0),
  );
  root.append(mark);

  box.replaceChildren(root);
}

const chartBox = document.getElementById('hero-chart');
if (chartBox) {
  drawHeroChart(chartBox, animate);
  let lastW = chartBox.clientWidth;
  let queued = false;
  window.addEventListener('resize', () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (chartBox.clientWidth === lastW) return;
      lastW = chartBox.clientWidth;
      drawHeroChart(chartBox, false);
    });
  });
}

// ------------------------------------------------------------------ one-time reveals

// Sections fade up once as they scroll into view. The comparison bars start at zero in
// the HTML (`is-waiting`) so they never flash full first.
const numbers = document.querySelector<HTMLElement>('.numbers');
const revealables = [...document.querySelectorAll<HTMLElement>('[data-reveal]')];
if (!animate || !('IntersectionObserver' in window)) {
  numbers?.classList.remove('is-waiting');
} else {
  document.documentElement.classList.add('js-reveal');
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const t = e.target as HTMLElement;
        t.classList.add('is-in');
        if (t === numbers) t.classList.remove('is-waiting');
        io.unobserve(t);
      }
    },
    { threshold: 0.2 },
  );
  for (const r of revealables) io.observe(r);
}

// ------------------------------------------------------------------ copy buttons

for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
  btn.addEventListener('click', async () => {
    const src = document.getElementById(btn.dataset.copy ?? '');
    if (!src) return;
    try {
      await navigator.clipboard.writeText(src.textContent ?? '');
      btn.textContent = 'Copied';
    } catch {
      btn.textContent = 'Press ⌘C to copy';
      const range = document.createRange();
      range.selectNodeContents(src);
      const sel = getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
    setTimeout(() => (btn.textContent = 'Copy'), 1800);
  });
}

// ------------------------------------------------------------------ GitHub stars (real count, shown only when there is one)

const starCount = document.getElementById('star-count');
if (starCount) {
  fetch('https://api.github.com/repos/rajsingh1301/webpulse', { headers: { Accept: 'application/vnd.github+json' } })
    .then((r) => (r.ok ? (r.json() as Promise<{ stargazers_count?: number }>) : null))
    .then((repo) => {
      const n = repo?.stargazers_count ?? 0;
      if (n > 0) {
        starCount.textContent = n.toLocaleString('en-IN');
        starCount.hidden = false;
      }
    })
    .catch(() => undefined);
}
