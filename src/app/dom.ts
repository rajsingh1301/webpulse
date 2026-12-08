import { initNav } from './nav.ts';
import { themeButton } from './theme.ts';

type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, string | number | boolean | null | undefined | EventListener>;

/** Minimal hyperscript helper: h('div', { class: 'x', onclick: fn }, 'text', child) */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Array<Child | Child[]>): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = String(v);
    else if (k === 'style') el.setAttribute('style', String(v));
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}

function append(el: Element, children: Array<Child | Child[]>): void {
  for (const c of children) {
    if (Array.isArray(c)) append(el, c);
    else if (c === null || c === undefined || c === false) continue;
    else el.append(c instanceof Node ? c : String(c));
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function svg(tag: string, attrs: Record<string, string | number> = {}, ...children: Element[]): SVGElement {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const c of children) el.append(c);
  return el;
}

export function mount(target: Element, node: Node): void {
  target.replaceChildren(node);
}

/** The same top bar on every page; `current` is the path of the page being shown. */
export function topbar(current?: '/compare' | '/app' | '/results'): HTMLElement {
  const links: Array<[string, string]> = [
    ['/compare', 'Compare'],
    ['/app', 'Rider app'],
    ['/results', 'Results'],
    ['https://github.com/rajsingh1301/webpulse', 'GitHub'],
  ];
  const nav = h('nav', { 'aria-label': 'Main' }, links.map(([href, label]) => h('a', { href, 'aria-current': href === current ? 'page' : null }, label)));
  initNav(nav);
  return h(
    'header',
    { class: 'topbar' },
    h('a', { class: 'brand', href: '/' }, h('span', { class: 'logo', 'aria-hidden': 'true' }), 'WebPulse'),
    nav,
    themeButton(),
    h('a', { class: 'btn primary small nav-cta', href: 'https://github.com/rajsingh1301/webpulse#use-the-sdk' }, 'Get started'),
  );
}

export const sleep =(ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function fmtMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

export function fmtKb(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export function rupees(n: number): string {
  return `₹${n.toLocaleString('en-IN')}`;
}
