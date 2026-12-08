/**
 * Blue "water drop" under the main nav. It marks the current page and, when you click
 * a link, flows to it using Motion (Framer Motion's engine) springs:
 *
 *  - each end of the bar has its own spring: the leading edge is quick, the trailing
 *    edge lags, so the bar stretches like a drop of water and then snaps together;
 *  - it keeps its volume: when stretched it gets thinner, when it settles it swells back.
 *
 * Moving between pages is a full page load, which would cut any animation short, so on
 * a click the drop flows to the new link first and the page changes once it has arrived.
 */
import { animate, type AnimationPlaybackControls } from 'motion';

const THICK = 3; // px, at rest
const LEAD = { type: 'spring', stiffness: 520, damping: 30, mass: 0.9 } as const;
const TRAIL = { type: 'spring', stiffness: 210, damping: 20, mass: 1 } as const;
const NAVIGATE_AFTER_MS = 380;

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function initNav(nav: HTMLElement): void {
  if (nav.dataset.bar) return;
  nav.dataset.bar = '1';
  const bar = document.createElement('span');
  bar.className = 'nav-bar';
  bar.setAttribute('aria-hidden', 'true');
  nav.append(bar);

  const current = () => nav.querySelector<HTMLAnchorElement>('a[aria-current="page"]');
  // Edges in px from the nav's left side, plus the vertical position.
  let left = 0;
  let right = 0;
  let top = 0;
  let shown = false;
  let anims: AnimationPlaybackControls[] = [];
  let target: HTMLElement | null = null;

  const draw = () => {
    const width = Math.max(0, right - left);
    const rest = target ? target.offsetWidth : width;
    // Same "volume": a stretched drop is thinner, a squeezed one is fatter.
    const thick = width > 0 ? Math.min(THICK * 1.8, Math.max(THICK * 0.45, (THICK * rest) / width)) : THICK;
    bar.style.transform = `translate(${left}px, ${top - thick / 2 + THICK / 2}px)`;
    bar.style.width = `${width}px`;
    bar.style.height = `${thick}px`;
  };

  const edgesOf = (link: HTMLElement) => ({ l: link.offsetLeft, r: link.offsetLeft + link.offsetWidth, t: link.offsetTop + link.offsetHeight + 2 });

  const stop = () => {
    for (const a of anims) a.stop();
    anims = [];
  };

  const setVisible = (on: boolean) => {
    if (on === shown) return;
    shown = on;
    bar.classList.toggle('is-shown', on);
  };

  /** Flow the drop to `link` (null = hide). */
  const moveTo = (link: HTMLElement | null, instant = false) => {
    stop();
    target = link;
    if (!link) {
      setVisible(false);
      return;
    }
    const to = edgesOf(link);
    if (instant || reducedMotion()) {
      left = to.l;
      right = to.r;
      top = to.t;
      draw();
      setVisible(true);
      return;
    }
    if (!shown) {
      // Nothing to flow from (landing page): grow out of the middle of the link.
      left = right = (to.l + to.r) / 2;
      top = to.t;
      draw();
      setVisible(true);
    }
    top = to.t;
    const goingRight = to.l > left;
    // The edge in the direction of travel leads; the other one trails behind.
    anims = [
      animate(left, to.l, { ...(goingRight ? TRAIL : LEAD), onUpdate: (v: number) => { left = v; draw(); } }),
      animate(right, to.r, { ...(goingRight ? LEAD : TRAIL), onUpdate: (v: number) => { right = v; draw(); } }),
    ];
  };

  const linkFrom = (e: Event) => (e.target as Element | null)?.closest?.('a') as HTMLAnchorElement | null;

  nav.addEventListener('click', (e) => {
    const a = linkFrom(e);
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (a.origin !== location.origin || a.getAttribute('aria-current') === 'page' || reducedMotion()) return;
    // Let the drop arrive on this page, then load the next one.
    e.preventDefault();
    moveTo(a);
    setTimeout(() => location.assign(a.href), NAVIGATE_AFTER_MS);
  });

  // The nav is built before it is attached; place the drop right after the page script
  // mounts it, before the first paint.
  queueMicrotask(() => moveTo(current(), true));
  window.addEventListener('resize', () => moveTo(target ?? current(), true));

  // Sticky header: show its frosted background and border once the page has scrolled.
  const onScroll = () => nav.closest('.topbar')?.classList.toggle('is-scrolled', window.scrollY > 4);
  window.addEventListener('scroll', onScroll, { passive: true });
  queueMicrotask(onScroll);
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) moveTo(current(), true);
  });
}

// Static pages (the landing page) load this file on its own.
document.querySelectorAll<HTMLElement>('.topbar nav').forEach(initNav);
