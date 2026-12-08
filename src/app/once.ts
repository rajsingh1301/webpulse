/**
 * True the first time a page is shown in this browser session. Intro animations use it
 * so they play once, and coming back to a page shows it finished, without a redraw flicker.
 */
export function firstVisit(page: string): boolean {
  const key = `webpulse:seen:${page}`;
  try {
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, '1');
  } catch {
    // Storage blocked: treat every visit as the first.
  }
  return true;
}

export const prefersReducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
