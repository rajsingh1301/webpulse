import type { BenchMode, BenchResults, ModeResult } from '../shared/bench-types.ts';
import { fmtKb, h, mount, topbar } from './dom.ts';
import { firstVisit, prefersReducedMotion } from './once.ts';

declare global {
  interface Window {
    /** Set by /bench-results/latest.js before this script runs: the results, or null when there are none. */
    __BENCH__?: BenchResults | null;
  }
}

const root = document.getElementById('root') as HTMLElement;
// One header for every state, so the nav bar animates once and is not rebuilt.
const header = topbar('/results');
const LABEL: Record<BenchMode, string> = { baseline: 'Standard app', reactive: 'Offline-first', predictive: 'WebPulse' };
const MODES: BenchMode[] = ['baseline', 'reactive', 'predictive'];

function sum(r: BenchResults, mode: BenchMode, key: keyof ModeResult): number {
  return r.scenarios.reduce((a, s) => a + (Number(s.modes[mode][key]) || 0), 0);
}
const bytes = (m: ModeResult) => (Number(m.bytesUp) || 0) + (Number(m.bytesDown) || 0);
const secs = (ms: number) => `${Math.round(ms / 1000)} s`;
const pct = (v: number, max: number) => `${max > 0 ? Math.round((v / max) * 100) : 0}%`;

/** One headline result: what changed, then the two apps as bars. */
function card(win: string, label: string, before: number, after: number, fmt: (v: number) => string): HTMLElement {
  const max = Math.max(before, after);
  return h(
    'article',
    { class: 'cmp' },
    h('p', { class: 'cmp-win' }, win),
    h('p', { class: 'cmp-label' }, label),
    h(
      'div',
      { class: 'cmp-bars' },
      h('div', { class: 'cmp-row' }, h('span', {}, 'Standard app'), h('i', {}, h('em', { style: `--w:${pct(before, max)}` })), h('b', {}, fmt(before))),
      h('div', { class: 'cmp-row is-wp' }, h('span', {}, 'With WebPulse'), h('i', {}, h('em', { style: `--w:${pct(after, max)}` })), h('b', {}, fmt(after))),
    ),
  );
}

function lessHeadline(before: number, after: number, noun: string): string {
  if (after <= 0) return `No ${noun}`;
  const ratio = before / after;
  return ratio >= 1.95 ? `${Math.round(ratio)}× less ${noun}` : `${Math.round((1 - after / before) * 100)}% less ${noun}`;
}

function render(r: BenchResults): void {
  // Bars grow once per session; on later visits they are already in place.
  const grow = firstVisit('results') && !prefersReducedMotion() ? ' is-waiting' : '';
  const n = r.scenarios.length;
  const waitB = sum(r, 'baseline', 'blockedMs');
  const waitP = sum(r, 'predictive', 'blockedMs');
  const ordB = sum(r, 'baseline', 'ordersCompleted');
  const ordP = sum(r, 'predictive', 'ordersCompleted');
  const errB = sum(r, 'baseline', 'errorsShown');
  const errP = sum(r, 'predictive', 'errorsShown');
  const dataB = r.scenarios.reduce((a, s) => a + bytes(s.modes.baseline), 0);
  const dataP = r.scenarios.reduce((a, s) => a + bytes(s.modes.predictive), 0);
  const unsafe = MODES.reduce((a, m) => a + sum(r, m, 'lostActions') + sum(r, m, 'duplicatePayments'), 0);
  // Results are averaged over runs, so 0.5 double charges over 2 runs = it happened in 1 run.
  const dupRuns = Math.round(sum(r, 'baseline', 'duplicatePayments') * (r.scenarios[0]?.runs ?? 1));

  // ---- how early WebPulse warned, per situation
  const leads = r.scenarios.filter((s) => s.modes.predictive.leadSec !== null).map((s) => ({ name: s.name, sec: s.modes.predictive.leadSec ?? 0 }));
  const maxLead = Math.max(1, ...leads.map((l) => l.sec));

  // ---- full numbers, folded away: one small table per measure, all three apps
  const table = (title: string, value: (m: ModeResult) => number, fmt: (v: number) => string, lowerIsBetter: boolean) =>
    h(
      'div',
      { class: 'num-table' },
      h('h3', {}, title),
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Situation'), MODES.map((m) => h('th', {}, LABEL[m])))),
        h(
          'tbody',
          {},
          r.scenarios.map((s) => {
            const vals = MODES.map((m) => value(s.modes[m]));
            const best = lowerIsBetter ? Math.min(...vals) : Math.max(...vals);
            return h('tr', {}, h('td', {}, s.name), vals.map((v) => h('td', { class: v === best && vals.some((x) => x !== best) ? 'best' : '' }, fmt(v))));
          }),
        ),
      ),
    );

  const p = r.predictor;
  mount(
    root,
    h(
      'div',
      { class: 'page results' },
      header,
      h('div', { class: 'res-intro' }, h('h1', {}, 'Results'), h('p', {}, `One scripted rider did the same deliveries in a standard app and in one with WebPulse, across ${n} bad-network situations.`)),

      h(
        'div',
        { class: `cmp-grid res-cards${grow}` },
        card(lessHeadline(waitB, waitP, 'waiting'), 'Time stuck on loading spinners', waitB, waitP, secs),
        card(ordP > ordB ? `${Math.round((ordP / ordB - 1) * 100)}% more orders` : 'Same orders', 'Deliveries finished in the same time', ordB, ordP, (v) => String(Math.round(v * 10) / 10)),
        card(errP === 0 ? 'Zero errors' : `${errB - errP} fewer errors`, 'Error messages the rider had to read', errB, errP, (v) => String(Math.round(v * 10) / 10)),
        card(lessHeadline(dataB, dataP, 'data'), 'Data sent and received', dataB, dataP, fmtKb),
      ),
      unsafe === 0
        ? h('p', { class: 'res-safe' }, 'No action was lost and no payment was charged twice, in any app.')
        : sum(r, 'predictive', 'lostActions') + sum(r, 'predictive', 'duplicatePayments') === 0
          ? h('p', { class: 'res-safe' }, dupRuns ? `WebPulse never charged a payment twice. The standard app charged a customer twice in ${dupRuns} run${dupRuns === 1 ? '' : 's'}.` : 'WebPulse never lost an action or charged a payment twice.')
          : '',

      h(
        'div',
        { class: 'res-pair' },
      leads.length
        ? h(
            'section',
            { class: 'res-sec', 'aria-labelledby': 'lead-title' },
            h('div', { class: 'sec-head' }, h('h2', { id: 'lead-title' }, 'How early it warns'), h('p', {}, 'Seconds of warning before the network dropped')),
            h(
              'div',
              { class: `lead-list${grow}` },
              leads.map((l) => h('div', { class: 'lead-row' }, h('span', {}, l.name), h('i', {}, h('em', { style: `--w:${pct(l.sec, maxLead)}` })), h('b', {}, l.sec > 0 ? `${l.sec.toFixed(1)} s` : 'none'))),
            ),
            h('p', { class: 'res-note' }, 'Short warnings come from sudden drops, like a lift door closing.'),
          )
        : '',

      r.commute.length
        ? h(
            'section',
            { class: 'res-sec', 'aria-labelledby': 'route-title' },
            h('div', { class: 'sec-head' }, h('h2', { id: 'route-title' }, 'It learns your route'), h('p', {}, 'The same daily commute, warning before the tunnel')),
            h(
              'div',
              { class: `days${grow}` },
              r.commute.map((d) =>
                h(
                  'div',
                  { class: `day${d.day === 1 ? ' first' : ''}` },
                  h('b', {}, `${Math.round(d.leadSec)} s`),
                  h('i', {}, h('em', { style: `--h:${pct(d.leadSec, Math.max(30, ...r.commute.map((c) => c.leadSec)))}` })),
                  h('small', {}, `Day ${d.day}`),
                ),
              ),
            ),
            h('p', { class: 'res-note' }, 'Day 1 has almost no warning. From day 2, WebPulse remembers where the signal dies.'),
          )
        : '',
      ),

      h(
        'details',
        { class: 'res-more' },
        h('summary', {}, 'All numbers, by situation'),
        h('p', { class: 'res-note' }, 'Includes an offline-first app: it saves work offline but does not predict. Green is the best in each row.'),
        h(
          'div',
          { class: 'num-tables' },
          table('Time on spinners', (m) => m.blockedMs, secs, true),
          table('Orders completed', (m) => m.ordersCompleted, (v) => String(v), false),
          table('Errors shown', (m) => m.errorsShown, (v) => String(v), true),
          table('Data sent and received', bytes, fmtKb, true),
        ),
      ),

      p
        ? h(
            'details',
            { class: 'res-more' },
            h('summary', {}, 'How accurate the prediction is'),
            h(
              'dl',
              { class: 'acc' },
              h('div', {}, h('dt', {}, 'Warnings that were right'), h('dd', {}, `${Math.round(p.heldOut.precision * 100)}%`)),
              h('div', {}, h('dt', {}, 'Drops warned 3 s or more ahead'), h('dd', {}, `${Math.round(p.heldOut.recall * 100)}%`)),
              h('div', {}, h('dt', {}, 'Typical warning'), h('dd', {}, `${p.heldOut.medianLeadSec.toFixed(1)} s`)),
            ),
            h('p', { class: 'res-note' }, `Tested on networks the model never saw. Logistic regression on ${p.features.length} signals, trained on ${p.trainedOn}.`),
            h('table', { class: 'weights' }, h('thead', {}, h('tr', {}, h('th', {}, 'Signal'), h('th', {}, 'Weight'))), h('tbody', {}, p.features.map((f, i) => h('tr', {}, h('td', {}, f), h('td', {}, p.weights[i].toFixed(2)))), h('tr', {}, h('td', {}, 'bias'), h('td', {}, p.bias.toFixed(2))))),
          )
        : '',

      h('p', { class: 'meta' }, `Measured ${new Date(r.generatedAt).toLocaleDateString()}, ${r.scenarios[0]?.runs ?? 1} runs per situation. ${r.environment}.`),
    ),
  );

  // Grow the bars once, right after they appear.
  requestAnimationFrame(() => requestAnimationFrame(() => root.querySelectorAll('.is-waiting').forEach((el) => el.classList.remove('is-waiting'))));
}

const showEmpty = () =>
    mount(
      root,
      h(
        'div',
        { class: 'page results' },
        header,
        h(
          'div',
          { class: 'state-panel', role: 'alert' },
          h('b', {}, 'No results yet'),
          h('p', {}, 'Run the benchmark once (about 25 min), then reload:'),
          h('pre', {}, 'npx playwright install chromium\nnpm run bench'),
          h('a', { class: 'btn primary', href: '/compare' }, 'Watch it live instead'),
        ),
      ),
    );

if (window.__BENCH__) {
  // Normal case: data is already here, so the page renders complete in its first frame.
  render(window.__BENCH__);
} else if (window.__BENCH__ === null) {
  showEmpty();
} else {
  // The data script did not load: fetch it instead.
  mount(root, h('div', { class: 'page results' }, header, h('p', { class: 'state-line', role: 'status' }, h('i', { class: 'spinner', 'aria-hidden': 'true' }), 'Loading results…')));
  fetch('/bench-results/latest.json', { cache: 'no-store' })
    .then((r) => (r.ok ? (r.json() as Promise<BenchResults>) : Promise.reject(new Error(String(r.status)))))
    .then(render)
    .catch(showEmpty);
}
