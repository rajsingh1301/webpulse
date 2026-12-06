/** Seconds of warning before a drop at `dropAt` (ms), from a list of level transitions. 0 = no warning. */
export function leadTimeSec(transitions: Array<{ t: number; from: string; to: string }>, dropAt: number, maxSec = 45): number {
  // The warning that counts is the last time the level left green before the drop.
  let warnAt: number | null = null;
  for (const tr of transitions) {
    if (tr.t > dropAt) break;
    if (tr.to === 'green') warnAt = null;
    if (tr.from === 'green' && tr.to !== 'green') warnAt = tr.t;
  }
  if (warnAt === null || dropAt - warnAt > maxSec * 1000) return 0;
  return (dropAt - warnAt) / 1000;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
