/**
 * Light and dark mode. By default the site follows the device setting; the button in the
 * top bar switches by hand and the choice is remembered. Each page's <head> applies a saved
 * choice before the first paint (no flash). Pages open in other tabs and the phones embedded
 * on Compare follow along through the `storage` event.
 */
export type Theme = 'light' | 'dark';

const KEY = 'webpulse:theme';
const PAPER: Record<Theme, string> = { light: '#fafaf9', dark: '#0f1114' };
const buttons = new Set<HTMLButtonElement>();

const deviceTheme = (): Theme => (typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

export function currentTheme(): Theme {
  const t = document.documentElement.dataset.theme;
  return t === 'light' || t === 'dark' ? t : deviceTheme();
}

function apply(t: Theme | null): void {
  if (t) document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  const now = currentTheme();
  for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) m.content = PAPER[now];
  for (const b of buttons) label(b);
}

function setTheme(t: Theme): void {
  apply(t);
  try {
    localStorage.setItem(KEY, t);
  } catch {
    // storage blocked: the choice lasts for this page only
  }
}

const SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6"/></svg>';
const MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.2 14.6A8.5 8.5 0 0 1 9.4 3.8a8.5 8.5 0 1 0 10.8 10.8z"/></svg>';

function label(b: HTMLButtonElement): void {
  const dark = currentTheme() === 'dark';
  // The icon shows what you switch to.
  b.innerHTML = dark ? SUN : MOON;
  b.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
  b.title = dark ? 'Light mode' : 'Dark mode';
}

/** Wire a theme button (created here, or already in static HTML). */
export function themeButton(existing?: HTMLButtonElement | null): HTMLButtonElement {
  const b = existing ?? document.createElement('button');
  b.type = 'button';
  b.classList.add('theme-btn');
  buttons.add(b);
  label(b);
  b.addEventListener('click', () => setTheme(currentTheme() === 'dark' ? 'light' : 'dark'));
  return b;
}

// Follow choices made in other tabs or in the page that embeds this one.
window.addEventListener('storage', (e) => {
  if (e.key === KEY) apply(e.newValue === 'light' || e.newValue === 'dark' ? e.newValue : null);
});
// Follow the device setting while no choice has been made.
if (typeof matchMedia === 'function') matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => apply((document.documentElement.dataset.theme as Theme | undefined) ?? null));
apply((document.documentElement.dataset.theme as Theme | undefined) ?? null);
