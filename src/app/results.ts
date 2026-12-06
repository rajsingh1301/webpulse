import type { BenchMode, BenchResults, ModeResult } from '../shared/bench-types.ts';
import { fmtKb, fmtMs, h, mount } from './dom.ts';

const root = document.getElementById('root') as HTMLElement;
const LABEL: Record<BenchMode, string> = { baseline: 'Standard', reactive: 'Offline-first', predictive: 'WebPulse' };
const MODES: BenchMode[] = ['baseline', 'reactive', 'predictive'];

function sum(r: BenchResults, mode: BenchMode, key: keyof ModeResult): number {
  return r.scenarios.reduce((a, s) => a + (Number(s.modes[mode][key]) || 0), 0);
}

function hero(label: string, before: string, after: string, note: string): HTMLElement {
  return h('div', { class: 'hero-stat' }, h('small', {}, label), h('div', { class: 'ba' }, h('s', {}, before), h('span', {}, '→'), h('b', {}, after)), h('small', { class: 'muted' }, note));
}

type Metric = { key: keyof ModeResult; label: string; fmt: (v: number) => string; lowerIsBetter: boolean };
const METRICS: Metric[] = [
  { key: 'ordersCompleted', label: 'Orders completed', fmt: (v) => String(v), lowerIsBetter: false },
  { key: 'errorsShown', label: 'Errors shown', fmt: (v) => String(v), lowerIsBetter: true },
  { key: 'blockedMs', label: 'Time stuck on spinners', fmt: fmtMs, lowerIsBetter: true },
  { key: 'lostActions', label: 'Lost actions', fmt: (v) => String(v), lowerIsBetter: true },
  { key: 'duplicatePayments', label: 'Duplicate payments', fmt: (v) => String(v), lowerIsBetter: true },
  { key: 'bytesUp', label: 'Uploaded', fmt: fmtKb, lowerIsBetter: true },
  { key: 'bytesDown', label: 'Downloaded', fmt: fmtKb, lowerIsBetter: true },
];

function bars(values: Record<BenchMode, number>, m: Metric): HTMLElement {
  const max = Math.max(1, ...MODES.map((k) => values[k]));
  return h(
    'div',
    { class: 'bars' },
    MODES.map((k) =>
      h('div', { class: `bar bar-${k}` }, h('span', { class: 'bar-label' }, LABEL[k]), h('span', { class: 'bar-track' }, h('i', { style: `width:${(values[k] / max) * 100}%` })), h('b', {}, m.fmt(values[k]))),
    ),
  );
}

function render(r: BenchResults): void {
  const errB = sum(r, 'baseline', 'errorsShown');
  const errP = sum(r, 'predictive', 'errorsShown');
  const stuckB = sum(r, 'baseline', 'blockedMs');
  const stuckP = sum(r, 'predictive', 'blockedMs');
  const lostB = sum(r, 'baseline', 'lostActions');
  const lostP = sum(r, 'predictive', 'lostActions');
  const dupB = sum(r, 'baseline', 'duplicatePayments');
  const dupP = sum(r, 'predictive', 'duplicatePayments');
  const p = r.predictor;

  mount(
    root,
    h(
      'div',
      { class: 'results' },
      h('header', { class: 'topbar' }, h('a', { class: 'brand', href: '/' }, h('span', { class: 'logo' }), 'WebPulse'), h('span', { class: 'muted' }, 'Benchmark results'), h('nav', {}, h('a', { href: '/compare' }, 'Live comparison'), h('a', { href: '/app' }, 'Rider app'))),
      h('p', { class: 'lede' }, 'How to read this: each bar is one version of the same app doing the same deliveries on the same network. Red = standard app, amber = offline-first app, green = WebPulse. Shorter is better except for orders completed.'),
      h('p', { class: 'lede' }, `Automated runs of the same rider script in three versions of the app, under ${r.scenarios.length} emulated network scenarios. Generated ${new Date(r.generatedAt).toLocaleString()} · ${r.environment}.`),
      h(
        'div',
        { class: 'hero-grid' },
        hero('Errors shown to the rider', String(errB), String(errP), 'all scenarios, standard → WebPulse'),
        hero('Time stuck on spinners', fmtMs(stuckB), fmtMs(stuckP), 'all scenarios'),
        hero('Orders completed', String(sum(r, 'baseline', 'ordersCompleted')), String(sum(r, 'predictive', 'ordersCompleted')), 'same rider script, same time'),
        lostB + dupB > 0
          ? hero('Lost or double-charged', String(lostB + dupB), String(lostP + dupP), 'writes lost or applied twice')
          : hero('Data over the network', fmtKb(sum(r, 'baseline', 'bytesUp') + sum(r, 'baseline', 'bytesDown')), fmtKb(sum(r, 'predictive', 'bytesUp') + sum(r, 'predictive', 'bytesDown')), 'up + down; lighter only when a drop is near'),
      ),
      r.scenarios.map((s) =>
        h(
          'section',
          { class: 'scenario-block' },
          h('h2', {}, s.name, h('small', { class: 'muted' }, ` · ${s.runs} run${s.runs > 1 ? 's' : ''} per mode`)),
          s.modes.predictive.leadSec !== null ? h('p', { class: 'lead' }, s.modes.predictive.leadSec > 0 ? `WebPulse warned ${s.modes.predictive.leadSec.toFixed(1)} s before the first drop.` : 'This drop gave no usable warning; WebPulse fell back to reacting.') : '',
          h('div', { class: 'metric-grid' }, METRICS.map((m) => h('div', { class: 'metric' }, h('small', {}, m.label), bars({ baseline: Number(s.modes.baseline[m.key]) || 0, reactive: Number(s.modes.reactive[m.key]) || 0, predictive: Number(s.modes.predictive[m.key]) || 0 }, m)))),
        ),
      ),
      r.commute.length
        ? h(
            'section',
            { class: 'scenario-block' },
            h('h2', {}, 'Dead-Zone Memory: the same commute, day after day'),
            h('p', { class: 'muted' }, 'The tunnel entrance gives only ~3 s of signal fade. After one trip WebPulse knows where the network dies and warns well before reaching it.'),
            h('div', { class: 'days' }, r.commute.map((d) => h('div', { class: 'daycol' }, h('div', { class: 'daybar', style: `height:${Math.min(100, (d.leadSec / 30) * 100)}%` }), h('b', {}, `${d.leadSec.toFixed(1)} s`), h('small', {}, `Day ${d.day}`)))),
          )
        : '',
      p
        ? h(
            'section',
            { class: 'scenario-block' },
            h('h2', {}, 'Predictor quality (held-out traces)'),
            h(
              'div',
              { class: 'hero-grid' },
              hero('Precision', '', `${Math.round(p.heldOut.precision * 100)}%`, 'warnings followed by a real drop'),
              hero('Recall', '', `${Math.round(p.heldOut.recall * 100)}%`, 'drops warned ≥3 s ahead'),
              hero('Median warning', '', `${p.heldOut.medianLeadSec.toFixed(1)} s`, `horizon ${p.heldOut.horizonSec} s`),
              hero('Evaluated on', '', String(p.heldOut.samples), 'probe samples'),
            ),
            h('p', { class: 'muted' }, `Model: logistic regression on ${p.features.length} features, trained on ${p.trainedOn}.`),
            h('table', { class: 'weights' }, h('tr', {}, h('th', {}, 'Feature'), h('th', {}, 'Weight')), p.features.map((f, i) => h('tr', {}, h('td', {}, f), h('td', {}, p.weights[i].toFixed(2)))), h('tr', {}, h('td', {}, 'bias'), h('td', {}, p.bias.toFixed(2)))),
          )
        : '',
    ),
  );
}

mount(root, h('div', { class: 'results' }, h('p', { class: 'state-line', role: 'status' }, h('i', { class: 'spinner', 'aria-hidden': 'true' }), 'Loading benchmark results…')));

fetch('/bench-results/latest.json', { cache: 'no-store' })
  .then((r) => (r.ok ? (r.json() as Promise<BenchResults>) : Promise.reject(new Error(String(r.status)))))
  .then(render)
  .catch(() =>
    mount(
      root,
      h(
        'div',
        { class: 'results' },
        h(
          'div',
          { class: 'state-panel', role: 'alert' },
          h('b', {}, 'No benchmark results to show yet'),
          h('p', {}, 'Results are created by running the benchmark once. In the project folder, run:'),
          h('pre', {}, 'npx playwright install chromium\nnpm run bench'),
          h('p', {}, 'It takes about 25 minutes. Then reload this page. Meanwhile, the live comparison shows the same thing in 80 seconds.'),
          h('a', { class: 'btn primary', href: '/compare' }, 'Open the live comparison'),
        ),
      ),
    ),
  );
