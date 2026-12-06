/**
 * Markdown report for bench results. Also runnable on its own to regenerate
 * bench/results/latest.md from latest.json:  node bench/report.ts
 */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import type { BenchResults, ModeResult } from '../src/shared/bench-types.ts';

const kb = (b: number) => `${Math.round(b / 1024).toLocaleString('en-US')} KB`;
const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const num = (v: number) => String(Math.round(v * 10) / 10);

export function markdown(r: BenchResults): string {
  const lines = ['# WebPulse benchmark results', '', `${r.environment}. Generated ${r.generatedAt}.`, ''];
  lines.push(...summary(r), '');
  for (const s of r.scenarios) {
    lines.push(`## ${s.name}`, '', `${s.runs} run${s.runs > 1 ? 's' : ''} per build, averaged.`, '', '| Metric | Standard | Offline-first | WebPulse |', '|---|---:|---:|---:|');
    const row = (label: string, k: keyof ModeResult, f: (v: number) => string) => {
      const cell = (m: ModeResult) => (m[k] === null ? '–' : f(m[k] as number));
      lines.push(`| ${label} | ${cell(s.modes.baseline)} | ${cell(s.modes.reactive)} | ${cell(s.modes.predictive)} |`);
    };
    row('Orders completed', 'ordersCompleted', num);
    row('Errors shown to rider', 'errorsShown', num);
    row('Time stuck on spinners', 'blockedMs', sec);
    row('Lost actions', 'lostActions', num);
    row('Duplicate payments', 'duplicatePayments', num);
    row('Uploaded over the link', 'bytesUp', kb);
    row('Downloaded over the link', 'bytesDown', kb);
    row('Median action → server ack', 'medianSyncMs', sec);
    const lead = s.modes.predictive.leadSec;
    lines.push('', `WebPulse warning before the first drop: **${lead === null ? '–' : `${lead.toFixed(1)} s`}**`, '');
  }
  if (r.commute.length) {
    lines.push('## Dead-Zone Memory (daily commute)', '', '| Day | Warning before the tunnel |', '|---|---:|');
    for (const d of r.commute) lines.push(`| ${d.day} | ${d.leadSec.toFixed(1)} s |`);
    lines.push('');
  }
  if (r.predictor) {
    const p = r.predictor.heldOut;
    lines.push('## Predictor (held-out scenarios)', '', `Precision ${Math.round(p.precision * 100)}% · recall ${Math.round(p.recall * 100)}% (≥3 s warning) · median warning ${p.medianLeadSec.toFixed(1)} s · ${p.samples} probe samples · horizon ${p.horizonSec} s.`, '');
  }
  return lines.join('\n');
}

/** Totals across scenarios, standard vs WebPulse. */
export function summary(r: BenchResults): string[] {
  const total = (m: 'baseline' | 'reactive' | 'predictive', k: keyof ModeResult) => r.scenarios.reduce((a, s) => a + (Number(s.modes[m][k]) || 0), 0);
  return [
    `| Across ${r.scenarios.length} scenarios | Standard app | Offline-first | **WebPulse** |`,
    '|---|---:|---:|---:|',
    `| Orders completed | ${num(total('baseline', 'ordersCompleted'))} | ${num(total('reactive', 'ordersCompleted'))} | **${num(total('predictive', 'ordersCompleted'))}** |`,
    `| Errors shown to the rider | ${num(total('baseline', 'errorsShown'))} | ${num(total('reactive', 'errorsShown'))} | **${num(total('predictive', 'errorsShown'))}** |`,
    `| Time stuck on spinners | ${sec(total('baseline', 'blockedMs'))} | ${sec(total('reactive', 'blockedMs'))} | **${sec(total('predictive', 'blockedMs'))}** |`,
    `| Data over the link (up + down) | ${kb(total('baseline', 'bytesUp') + total('baseline', 'bytesDown'))} | ${kb(total('reactive', 'bytesUp') + total('reactive', 'bytesDown'))} | **${kb(total('predictive', 'bytesUp') + total('predictive', 'bytesDown'))}** |`,
    `| Lost actions / duplicate payments | ${num(total('baseline', 'lostActions'))} / ${num(total('baseline', 'duplicatePayments'))} | ${num(total('reactive', 'lostActions'))} / ${num(total('reactive', 'duplicatePayments'))} | **${num(total('predictive', 'lostActions'))} / ${num(total('predictive', 'duplicatePayments'))}** |`,
  ];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = JSON.parse(await readFile('bench/results/latest.json', 'utf8')) as BenchResults;
  await writeFile('bench/results/latest.md', markdown(r));
  console.log('Wrote bench/results/latest.md');
}
