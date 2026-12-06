import type { Api, WriteResult } from './api.ts';
import { fmtMs, h, mount, rupees } from './dom.ts';
import { capturePhoto } from './photo.ts';
import type { EarningsSummary, OrderDetail, OrderStatus, OrderSummary } from '../shared/types.ts';

export interface Metrics {
  mode: string;
  /** distinct user actions (writes) the rider performed */
  actions: number;
  /** actions the rider saw succeed (confirmed or safely queued) */
  succeeded: number;
  /** error messages the rider had to read */
  errorsShown: number;
  /** actions the rider gave up on after retrying */
  gaveUp: number;
  /** screens that failed to open */
  screenFailures: number;
  /** time the rider spent waiting on a spinner */
  blockedMs: number;
  ordersCompleted: number;
  actionIds: string[];
  /** ms from action to server acknowledgement (null = not yet) */
  acks: Array<{ id: string; at: number; ackAt: number | null }>;
}

interface MapState {
  status: 'loading' | 'ok' | 'error';
  url?: string;
  quality?: 'hd' | 'lite';
  bytes?: number;
  fromCache?: boolean;
  error?: string;
}

type View =
  | { name: 'list' }
  | { name: 'order'; id: string; detail: OrderDetail | null; fromCache: boolean; error: string | null; map: MapState };

interface Toast {
  id: number;
  text: string;
  kind: 'error' | 'info' | 'ok';
}

export interface RiderOptions {
  session: string;
  /** element shown in the header to reflect network state */
  netBadge?: () => HTMLElement | null;
  /** one line describing how often orders are refreshed right now */
  syncLabel?: () => string | null;
  /** short explanation of the map quality decision */
  mapNote?: (m: { quality: 'hd' | 'lite'; fromCache: boolean }) => string;
}

/** The demo app: a food-delivery rider's day. Same UI for all modes; only the Api differs. */
export class RiderApp {
  readonly metrics: Metrics;
  orders: OrderSummary[] = [];
  view: View = { name: 'list' };
  private root: HTMLElement;
  private api: Api;
  private opts: RiderOptions;
  private busy: string | null = null;
  private toasts: Toast[] = [];
  private toastSeq = 0;
  private pending = new Map<string, number>();
  private paid = new Set<string>();
  private proofDone = new Set<string>();
  private summary: { value: EarningsSummary; where: 'remote' | 'local' } | null = null;
  private renderQueued = false;

  constructor(root: HTMLElement, api: Api, opts: RiderOptions) {
    this.root = root;
    this.api = api;
    this.opts = opts;
    this.metrics = {
      mode: api.mode,
      actions: 0,
      succeeded: 0,
      errorsShown: 0,
      gaveUp: 0,
      screenFailures: 0,
      blockedMs: 0,
      ordersCompleted: 0,
      actionIds: [],
      acks: [],
    };
  }

  // ------------------------------------------------------------------ user operations

  /** Load the order list. Returns false if it could not be loaded. */
  async loadOrders(): Promise<boolean> {
    return this.read('Loading orders', async () => {
      const r = await this.api.orders();
      // Keep local progress the server may not know about yet.
      const local = new Map(this.orders.map((o) => [o.id, o.status]));
      this.orders = r.data.map((o) => ({ ...o, status: maxStatus(o.status, local.get(o.id)) }));
      void this.refreshSummary();
    });
  }

  /** Background refresh (periodic sync): never blocks or alarms the rider. */
  async refreshOrders(): Promise<void> {
    const r = await this.api.orders();
    const local = new Map(this.orders.map((o) => [o.id, o.status]));
    this.orders = r.data.map((o) => ({ ...o, status: maxStatus(o.status, local.get(o.id)) }));
    this.lastRefresh = Date.now();
    this.render();
  }

  lastRefresh: number | null = null;

  private async loadMap(id: string): Promise<void> {
    try {
      const m = await this.api.orderMap(id);
      if (this.view.name !== 'order' || this.view.id !== id) return;
      this.releaseMap();
      this.view = { ...this.view, map: { status: 'ok', url: URL.createObjectURL(m.blob), quality: m.quality, bytes: m.blob.size, fromCache: m.fromCache } };
    } catch (e) {
      if (this.view.name !== 'order' || this.view.id !== id) return;
      this.view = { ...this.view, map: { status: 'error', error: (e as Error).message } };
    }
    this.render();
  }

  private releaseMap(): void {
    if (this.view.name === 'order' && this.view.map.url) URL.revokeObjectURL(this.view.map.url);
  }

  async openOrder(id: string): Promise<boolean> {
    this.releaseMap();
    this.view = { name: 'order', id, detail: null, fromCache: false, error: null, map: { status: 'loading' } };
    this.render();
    let ok = true;
    await this.read('Opening order', async () => {
      try {
        const r = await this.api.order(id);
        if (this.view.name === 'order' && this.view.id === id) {
          const local = this.orders.find((o) => o.id === id)?.status;
          this.view = { ...this.view, detail: { ...r.data, status: maxStatus(r.data.status, local) }, fromCache: r.fromCache, error: null };
        }
      } catch (e) {
        ok = false;
        if (this.view.name === 'order' && this.view.id === id) this.view = { ...this.view, error: (e as Error).message };
        throw e;
      }
    });
    if (ok) void this.loadMap(id);
    return ok;
  }

  async backToList(): Promise<boolean> {
    this.releaseMap();
    this.view = { name: 'list' };
    this.render();
    return this.loadOrders();
  }

  async pickUp(id: string): Promise<boolean> {
    if (this.statusOf(id) !== 'assigned') return true;
    const ok = await this.write(`${id}-picked`, 'Marking picked up', () => this.api.setStatus(id, 'picked', this.aid(id, 'picked')), id);
    if (ok) this.setLocalStatus(id, 'picked');
    return ok;
  }

  async deliver(id: string): Promise<boolean> {
    if (this.statusOf(id) === 'delivered') return true;
    if (!this.proofDone.has(id)) {
      const ok = await this.write(`${id}-proof`, 'Uploading photo', async () => {
        const photo = await this.api.preparePhoto(await capturePhoto(id));
        return this.api.uploadProof(id, photo, this.aid(id, 'proof'));
      }, id);
      if (!ok) return false;
      this.proofDone.add(id);
    }
    const trail = gpsTrail(id);
    const ok = await this.write(`${id}-delivered`, 'Marking delivered', () => this.api.setStatus(id, 'delivered', this.aid(id, 'delivered'), { trail }), id);
    if (ok) this.setLocalStatus(id, 'delivered');
    return ok;
  }

  async collect(id: string, method: 'upi' | 'cash'): Promise<boolean> {
    if (this.paid.has(id)) return true;
    const o = this.orders.find((x) => x.id === id);
    if (!o) return false;
    const ok = await this.write(`${id}-pay`, method === 'upi' ? 'Confirming UPI payment' : 'Recording cash', () => this.api.pay(id, o.amount, method, this.aid(id, 'pay')), id);
    if (ok) {
      this.paid.add(id);
      this.toast(`${rupees(o.amount)} collected via ${method.toUpperCase()}`, 'ok');
    }
    return ok;
  }

  async track(event: string, key: string): Promise<boolean> {
    try {
      // Fire-and-forget analytics: never blocks the rider.
      await this.api.track(event, `ev-${key}-${this.opts.session}`);
      return true;
    } catch {
      return false;
    }
  }

  needsPayment(id: string): boolean {
    const o = this.orders.find((x) => x.id === id);
    return !!o && o.payment === 'cod' && !this.paid.has(id);
  }

  statusOf(id: string): OrderStatus {
    return this.orders.find((o) => o.id === id)?.status ?? 'assigned';
  }

  // ------------------------------------------------------------------ plumbing

  private aid(orderId: string, step: string): string {
    return `${orderId}-${step}-${this.opts.session}`;
  }

  private async read(label: string, fn: () => Promise<void>): Promise<boolean> {
    const t0 = performance.now();
    this.busy = label;
    this.render();
    try {
      await fn();
      return true;
    } catch (e) {
      this.metrics.screenFailures += 1;
      this.metrics.errorsShown += 1;
      this.toast((e as Error).message || 'Could not load', 'error');
      return false;
    } finally {
      this.metrics.blockedMs += performance.now() - t0;
      this.busy = null;
      this.render();
    }
  }

  private async write(key: string, label: string, fn: () => Promise<WriteResult>, orderId: string): Promise<boolean> {
    const id = `${key}-${this.opts.session}`;
    if (!this.metrics.actionIds.includes(id)) {
      this.metrics.actionIds.push(id);
      this.metrics.actions += 1;
    }
    const t0 = performance.now();
    const at = Date.now();
    this.busy = label;
    this.render();
    try {
      const r = await fn();
      this.metrics.succeeded += 1;
      const ack = { id, at, ackAt: r.queued ? null : Date.now() };
      this.metrics.acks.push(ack);
      if (r.queued) {
        this.pending.set(orderId, (this.pending.get(orderId) ?? 0) + 1);
        void r.synced.then(() => {
          ack.ackAt = Date.now();
          this.pending.set(orderId, Math.max(0, (this.pending.get(orderId) ?? 1) - 1));
          this.render();
        });
      }
      return true;
    } catch (e) {
      this.metrics.errorsShown += 1;
      this.toast(`${label} failed: ${(e as Error).message}. Try again.`, 'error');
      return false;
    } finally {
      this.metrics.blockedMs += performance.now() - t0;
      this.busy = null;
      this.render();
    }
  }

  private setLocalStatus(id: string, status: OrderStatus): void {
    this.orders = this.orders.map((o) => (o.id === id ? { ...o, status } : o));
    if (this.view.name === 'order' && this.view.id === id && this.view.detail) this.view = { ...this.view, detail: { ...this.view.detail, status } };
    void this.refreshSummary();
  }

  private async refreshSummary(): Promise<void> {
    try {
      this.summary = await this.api.summary(() => this.localSummary());
      this.render();
    } catch {
      // keep the last value
    }
  }

  private localSummary(): EarningsSummary {
    const delivered = this.orders.filter((o) => o.status === 'delivered');
    const paidOrders = this.orders.filter((o) => this.paid.has(o.id));
    const collected = paidOrders.reduce((a, o) => a + o.amount, 0);
    return { delivered: delivered.length, collected, cash: 0, upi: 0, paidOrders: paidOrders.length, earnings: delivered.length * 45 + Math.round(collected * 0.02) };
  }

  toast(text: string, kind: Toast['kind'] = 'info'): void {
    const t = { id: ++this.toastSeq, text, kind };
    this.toasts = [...this.toasts.slice(-2), t];
    this.render();
    setTimeout(() => {
      this.toasts = this.toasts.filter((x) => x !== t);
      this.render();
    }, 3500);
  }

  // ------------------------------------------------------------------ rendering

  render(): void {
    if (this.renderQueued) return;
    this.renderQueued = true;
    requestAnimationFrame(() => {
      this.renderQueued = false;
      this.draw();
    });
  }

  private draw(): void {
    const v = this.view;
    const screen = v.name === 'list' ? this.listView() : this.orderView(v);
    mount(
      this.root,
      h(
        'div',
        { class: 'rider' },
        h(
          'header',
          { class: 'rider-top' },
          v.name === 'order' ? h('button', { class: 'back', onclick: () => void this.backToList(), 'aria-label': 'Back to orders' }, '←') : h('span', { class: 'avatar' }, 'R'),
          h('div', { class: 'who' }, h('b', {}, v.name === 'order' ? v.id : 'Ravi Kumar'), h('small', {}, v.name === 'order' ? 'Order details' : 'Delivery partner · Shift 2')),
          this.opts.netBadge?.() ?? '',
        ),
        h('main', { class: 'rider-body' }, screen),
        this.busy ? h('div', { class: 'busy' }, h('i', { class: 'spinner' }), this.busy) : '',
        h('div', { class: 'toasts' }, this.toasts.map((t) => h('div', { class: `toast toast-${t.kind}` }, t.text))),
      ),
    );
  }

  private listView(): HTMLElement {
    const s = this.summary?.value;
    const done = this.orders.filter((o) => o.status === 'delivered').length;
    return h(
      'div',
      {},
      h(
        'div',
        { class: 'earn' },
        h('div', {}, h('small', {}, "Today's earnings"), h('b', {}, rupees(s?.earnings ?? 0))),
        h('div', {}, h('small', {}, 'Delivered'), h('b', {}, `${done}/${this.orders.length}`)),
        this.summary?.where === 'local' ? h('span', { class: 'tag' }, 'computed on device') : '',
      ),
      this.syncLine(),
      this.orders.length === 0 ? h('p', { class: 'empty' }, 'No orders loaded yet.') : '',
      h('ul', { class: 'orders' }, this.orders.map((o) => this.orderCard(o))),
    );
  }

  private orderCard(o: OrderSummary): HTMLElement {
    const pend = this.pending.get(o.id) ?? 0;
    return h(
      'li',
      {},
      h(
        'button',
        { class: `order st-${o.status}`, onclick: () => void this.openOrder(o.id) },
        h('div', { class: 'order-main' }, h('b', {}, o.customer), h('small', {}, `${o.area} · ${o.id}`)),
        h('div', { class: 'order-side' }, h('b', {}, rupees(o.amount)), h('span', { class: `pill pill-${o.status}` }, statusText(o.status))),
        pend ? h('span', { class: 'sync pending' }, `⏳ ${pend} waiting to sync`) : '',
      ),
    );
  }

  private orderView(v: Extract<View, { name: 'order' }>): HTMLElement {
    if (v.error) {
      return h(
        'div',
        { class: 'error-screen' },
        h('div', { class: 'big' }, '📡'),
        h('b', {}, "Couldn't open this order"),
        h('p', {}, v.error),
        h('button', { class: 'btn', onclick: () => void this.openOrder(v.id) }, 'Try again'),
      );
    }
    const d = v.detail;
    if (!d) return h('div', { class: 'skeleton' }, h('div', {}), h('div', {}), h('div', {}));
    const pend = this.pending.get(d.id) ?? 0;
    const status = this.statusOf(d.id);
    return h(
      'div',
      { class: 'detail' },
      v.fromCache ? h('div', { class: 'banner' }, 'Showing saved copy — you are offline') : '',
      h('div', { class: 'card' }, h('b', {}, d.customer), h('div', {}, d.address), h('small', {}, `📍 ${d.landmark}`), h('small', {}, `📞 ${d.phone}`)),
      this.mapCard(v.map),
      h('div', { class: 'card note' }, h('small', {}, 'Instructions'), h('div', {}, d.instructions)),
      h(
        'div',
        { class: 'card' },
        h('small', {}, `${d.items.length} items · ${d.payment === 'cod' ? 'Cash / UPI on delivery' : 'Prepaid'}`),
        h('ul', { class: 'items' }, d.items.map((it) => h('li', {}, h('span', {}, `${it.qty} × ${it.name}`), h('span', {}, rupees(it.qty * it.price))))),
        h('div', { class: 'total' }, h('span', {}, 'To collect'), h('b', {}, d.payment === 'cod' ? rupees(d.amount) : '—')),
      ),
      pend ? h('div', { class: 'sync-note' }, `⏳ ${pend} update${pend > 1 ? 's' : ''} saved on this phone, will sync automatically`) : '',
      h('div', { class: 'actions' }, this.actionsFor(d.id, status)),
    );
  }

  private syncLine(): HTMLElement | string {
    const label = this.opts.syncLabel?.();
    if (!label) return '';
    const ago = this.lastRefresh ? Math.round((Date.now() - this.lastRefresh) / 1000) : null;
    return h('div', { class: 'sync-line' }, h('span', {}, `🔄 ${label}`), ago !== null ? h('small', {}, `updated ${ago}s ago`) : '');
  }

  private mapCard(m: MapState): HTMLElement {
    if (m.status === 'loading') return h('div', { class: 'card map loading' }, h('div', { class: 'map-ph' }, 'Loading map…'));
    if (m.status === 'error') return h('div', { class: 'card map' }, h('div', { class: 'map-ph' }, `🗺️ ${m.error}`));
    const kb = Math.max(1, Math.round((m.bytes ?? 0) / 1024));
    const note = this.opts.mapNote?.({ quality: m.quality ?? 'hd', fromCache: !!m.fromCache }) ?? '';
    return h(
      'div',
      { class: 'card map' },
      h('img', { src: m.url ?? '', alt: 'Route from restaurant to customer' }),
      h('div', { class: 'map-meta' }, h('span', { class: `q q-${m.quality}` }, m.quality === 'hd' ? 'HD map' : 'Light map'), h('small', {}, `${kb} KB${m.fromCache ? ' · saved copy' : ''}${note ? ` · ${note}` : ''}`)),
    );
  }

  private actionsFor(id: string, status: OrderStatus): HTMLElement[] {
    if (status === 'assigned') return [h('button', { class: 'btn primary', onclick: () => void this.pickUp(id) }, 'Picked up from restaurant')];
    if (status === 'picked') return [h('button', { class: 'btn primary', onclick: () => void this.deliver(id) }, '📷 Take photo & mark delivered')];
    if (this.needsPayment(id)) {
      return [
        h('button', { class: 'btn primary', onclick: () => void this.collect(id, 'upi') }, 'Collect via UPI'),
        h('button', { class: 'btn', onclick: () => void this.collect(id, 'cash') }, 'Collected cash'),
      ];
    }
    return [h('div', { class: 'done' }, '✓ Order complete')];
  }
}

function statusText(s: OrderStatus): string {
  return s === 'assigned' ? 'To pick up' : s === 'picked' ? 'On the way' : 'Delivered';
}

const RANK: Record<OrderStatus, number> = { assigned: 0, picked: 1, delivered: 2 };
function maxStatus(a: OrderStatus, b: OrderStatus | undefined): OrderStatus {
  return b && RANK[b] > RANK[a] ? b : a;
}

export function describeMetrics(m: Metrics): string {
  return `${m.ordersCompleted} orders · ${m.errorsShown} errors · ${fmtMs(m.blockedMs)} waiting`;
}

/** The rider's GPS breadcrumbs for this delivery (sent with "delivered", as real delivery apps do). ~3 KB of JSON. */
function gpsTrail(orderId: string): Array<{ t: number; lat: number; lon: number; acc: number; spd: number }> {
  let seed = 0;
  for (let i = 0; i < orderId.length; i++) seed = (seed * 31 + orderId.charCodeAt(i)) >>> 0;
  const now = Date.now();
  return Array.from({ length: 40 }, (_, i) => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const j = (seed >>> 8) / 2 ** 24;
    return {
      t: now - (40 - i) * 15_000,
      lat: Math.round((28.6139 + i * 0.00042 + j * 0.0001) * 1e6) / 1e6,
      lon: Math.round((77.209 + i * 0.00051 - j * 0.0001) * 1e6) / 1e6,
      acc: Math.round(4 + j * 9),
      spd: Math.round((5 + j * 6) * 10) / 10,
    };
  });
}
