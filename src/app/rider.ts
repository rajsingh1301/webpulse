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
  private listError: string | null = null;
  private loadingList = false;
  /** re-rendered on every state change */
  private screen: HTMLElement;
  /** dialogs live outside the re-rendered tree so typing and focus are never lost */
  private overlay: HTMLElement;

  constructor(root: HTMLElement, api: Api, opts: RiderOptions) {
    this.screen = h('div', { class: 'rider-screen' });
    this.overlay = h('div', { class: 'rider-overlay' });
    root.replaceChildren(this.screen, this.overlay);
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
    this.loadingList = true;
    const ok = await this.read('Loading orders', async () => {
      try {
        const r = await this.api.orders();
        // Keep local progress the server may not know about yet.
        const local = new Map(this.orders.map((o) => [o.id, o.status]));
        this.orders = r.data.map((o) => ({ ...o, status: maxStatus(o.status, local.get(o.id)) }));
        this.listError = null;
        void this.refreshSummary();
      } catch (e) {
        this.listError = (e as Error).message || 'Network error';
        throw e;
      }
    });
    this.loadingList = false;
    this.render();
    return ok;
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
      this.toast(`${rupees(o.amount)} ${method === 'upi' ? 'UPI' : 'cash'} payment recorded`, 'ok');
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
      this.toast(`${(e as Error).message || 'Could not load'}. Tap “Try again” when you have signal.`, 'error');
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
      this.toast(`${label} didn’t go through (${((e as Error).message || 'network error').toLowerCase()}). Check your signal and tap the button again.`, 'error');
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
      this.screen,
      h(
        'div',
        { class: 'rider' },
        h(
          'header',
          { class: 'rider-top' },
          v.name === 'order' ? h('button', { class: 'back', onclick: () => void this.backToList(), 'aria-label': 'Back to all orders' }, '‹') : h('span', { class: 'avatar', 'aria-hidden': 'true' }, 'R'),
          h('div', { class: 'who' }, h('b', {}, v.name === 'order' ? v.id : 'Ravi Kumar'), h('small', {}, v.name === 'order' ? 'Order details' : 'Delivery partner · Shift 2')),
          this.opts.netBadge?.() ?? '',
        ),
        h('main', { class: 'rider-body' }, screen),
        this.busy ? h('div', { class: 'busy', role: 'status' }, h('i', { class: 'spinner', 'aria-hidden': 'true' }), `${this.busy}…`) : '',
        h('div', { class: 'toasts', 'aria-live': 'polite' }, this.toasts.map((t) => h('div', { class: `toast toast-${t.kind}`, role: t.kind === 'error' ? 'alert' : 'status' }, t.text))),
      ),
    );
  }

  private listView(): HTMLElement {
    const s = this.summary?.value;
    const done = this.orders.filter((o) => o.status === 'delivered' && !this.needsPayment(o.id)).length;
    const next = this.orders.find((o) => o.status !== 'delivered' || this.needsPayment(o.id));
    let body: HTMLElement | HTMLElement[];
    if (this.orders.length === 0 && (this.loadingList || this.busy)) {
      body = h('div', { class: 'list-loading', role: 'status' }, h('p', {}, 'Loading your orders…'), h('div', { class: 'skeleton' }, h('div', {}), h('div', {}), h('div', {})));
    } else if (this.orders.length === 0 && this.listError) {
      body = h(
        'div',
        { class: 'state-card' },
        h('div', { class: 'big', 'aria-hidden': 'true' }, '📡'),
        h('b', {}, 'Couldn’t load your orders'),
        h('p', {}, `${this.listError}. Move to a spot with signal, then try again.`),
        h('button', { class: 'btn dark', onclick: () => void this.loadOrders() }, 'Try again'),
      );
    } else if (this.orders.length === 0) {
      body = h(
        'div',
        { class: 'state-card' },
        h('div', { class: 'big', 'aria-hidden': 'true' }, '🛵'),
        h('b', {}, 'No orders assigned yet'),
        h('p', {}, 'New orders appear here automatically. You can also check now.'),
        h('button', { class: 'btn dark', onclick: () => void this.loadOrders() }, 'Check for orders'),
      );
    } else {
      body = [
        next
          ? h('p', { class: 'hint' }, done === 0 ? 'Tap the highlighted order to start your first delivery.' : 'Next up is highlighted. Tap it to continue.')
          : h('p', { class: 'hint done-hint' }, 'All deliveries done for this shift. Nice work!'),
        h('ul', { class: 'orders' }, this.orders.map((o) => this.orderCard(o, o === next))),
      ];
    }
    return h(
      'div',
      {},
      h(
        'div',
        { class: 'earn' },
        h('div', {}, h('small', {}, 'Earned today'), h('b', {}, rupees(s?.earnings ?? 0))),
        h('div', {}, h('small', {}, 'Completed'), h('b', {}, `${done} of ${this.orders.length}`)),
        this.summary?.where === 'local' ? h('span', { class: 'tag' }, 'Worked out on this phone') : '',
      ),
      this.syncLine(),
      body,
    );
  }

  private orderCard(o: OrderSummary, isNext: boolean): HTMLElement {
    const pend = this.pending.get(o.id) ?? 0;
    const label = this.needsPayment(o.id) && o.status === 'delivered' ? 'Collect payment' : statusText(o.status);
    return h(
      'li',
      {},
      h(
        'button',
        { class: `order st-${o.status}${isNext ? ' next' : ''}`, onclick: () => void this.openOrder(o.id), 'aria-label': `${o.customer}, ${o.area}, ${rupees(o.amount)}, ${label}${isNext ? ', next up' : ''}` },
        isNext ? h('span', { class: 'next-tag' }, 'Next up') : '',
        h('div', { class: 'order-main' }, h('b', {}, o.customer), h('small', {}, `${o.area}, ${o.id}`)),
        h('div', { class: 'order-side' }, h('b', {}, rupees(o.amount)), h('span', { class: `pill pill-${o.status}` }, label)),
        pend ? h('span', { class: 'sync pending' }, `${pend} change${pend > 1 ? 's' : ''} saved on this phone, syncing when possible`) : '',
      ),
    );
  }

  private orderView(v: Extract<View, { name: 'order' }>): HTMLElement {
    if (v.error) {
      return h(
        'div',
        { class: 'state-card' },
        h('div', { class: 'big', 'aria-hidden': 'true' }, '📡'),
        h('b', {}, 'Couldn’t open this order'),
        h('p', {}, `${v.error}. It wasn’t saved on this phone before the signal dropped. Try again when you have signal.`),
        h('button', { class: 'btn dark', onclick: () => void this.openOrder(v.id) }, 'Try again'),
        h('button', { class: 'btn ghost', onclick: () => void this.backToList() }, 'Back to all orders'),
      );
    }
    const d = v.detail;
    if (!d) return h('div', { class: 'list-loading', role: 'status' }, h('p', {}, 'Opening order…'), h('div', { class: 'skeleton' }, h('div', {}), h('div', {}), h('div', {})));
    const pend = this.pending.get(d.id) ?? 0;
    const status = this.statusOf(d.id);
    return h(
      'div',
      { class: 'detail' },
      v.fromCache ? h('div', { class: 'banner', role: 'status' }, 'No signal. Showing the copy saved on this phone.') : '',
      this.stepper(d, status),
      h('div', { class: 'card' }, h('b', {}, d.customer), h('div', {}, d.address), h('small', {}, `📍 ${d.landmark}`), h('small', {}, `📞 ${d.phone}`)),
      this.mapCard(v.map),
      h('div', { class: 'card note' }, h('small', {}, 'Customer’s note'), h('div', {}, d.instructions)),
      h(
        'div',
        { class: 'card' },
        h('small', {}, `${d.items.length} items, ${d.payment === 'cod' ? 'pay on delivery (cash or UPI)' : 'already paid online'}`),
        h('ul', { class: 'items' }, d.items.map((it) => h('li', {}, h('span', {}, `${it.qty} × ${it.name}`), h('span', {}, rupees(it.qty * it.price))))),
        h('div', { class: 'total' }, h('span', {}, d.payment === 'cod' ? 'To collect' : 'To collect (prepaid)'), h('b', {}, d.payment === 'cod' ? rupees(d.amount) : rupees(0))),
      ),
      pend ? h('div', { class: 'sync-note', role: 'status' }, `${pend} change${pend > 1 ? 's' : ''} saved on this phone. They’ll sync by themselves; you can keep working.`) : '',
      h('div', { class: 'actions' }, this.actionsFor(d.id, status, d.amount)),
    );
  }

  /** Where the rider is in this delivery, and what to do next, in one sentence. */
  private stepper(d: OrderDetail, status: OrderStatus): HTMLElement {
    const cod = d.payment === 'cod';
    const steps = cod ? ['Pick up', 'Deliver', 'Get paid'] : ['Pick up', 'Deliver'];
    const paid = !this.needsPayment(d.id);
    let current = status === 'assigned' ? 0 : status === 'picked' ? 1 : cod && !paid ? 2 : steps.length;
    if (current > steps.length) current = steps.length;
    const say =
      current === 0
        ? 'Collect the food from the restaurant, then tap the green button.'
        : current === 1
          ? 'At the customer’s door, take a photo of the parcel to mark it delivered.'
          : current === 2
            ? `Collect ${rupees(d.amount)} by UPI or in cash.`
            : 'This delivery is complete. Go back for the next order.';
    return h(
      'div',
      { class: 'stepper' },
      h(
        'ol',
        { 'aria-label': 'Delivery progress' },
        steps.map((label, i) =>
          h('li', { class: i < current ? 'done' : i === current ? 'now' : '', 'aria-current': i === current ? 'step' : null }, h('span', { class: 'dotnum', 'aria-hidden': 'true' }, i < current ? '✓' : String(i + 1)), label),
        ),
      ),
      h('p', {}, say),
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

  private actionsFor(id: string, status: OrderStatus, amount: number): HTMLElement[] {
    const busy = this.busy !== null;
    if (status === 'assigned') return [h('button', { class: 'btn primary', disabled: busy, onclick: () => void this.pickUp(id) }, 'I’ve picked up the food')];
    if (status === 'picked') return [h('button', { class: 'btn primary', disabled: busy, onclick: () => void this.deliver(id) }, '📷 Take photo and mark delivered')];
    if (this.needsPayment(id)) {
      return [
        h('button', { class: 'btn primary', disabled: busy, onclick: () => void this.collect(id, 'upi') }, `Customer paid ${rupees(amount)} by UPI`),
        h('button', { class: 'btn', disabled: busy, onclick: () => this.openCashForm(id) }, `Collect ${rupees(amount)} in cash`),
      ];
    }
    return [h('div', { class: 'done', role: 'status' }, '✓ Order complete'), h('button', { class: 'btn ghost', onclick: () => void this.backToList() }, 'Back to all orders')];
  }

  // ------------------------------------------------------------------ cash form

  /** Ask how much cash the customer handed over, check it, and show the change to give back. */
  openCashForm(id: string): void {
    const o = this.orders.find((x) => x.id === id);
    if (!o) return;
    const due = o.amount;
    const errId = `cash-err-${id}`;
    const helpId = `cash-help-${id}`;
    const input = h('input', { id: `cash-${id}`, type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: String(Math.ceil(due / 100) * 100), 'aria-describedby': `${helpId} ${errId}` }) as HTMLInputElement;
    const error = h('p', { class: 'field-error', id: errId, role: 'alert' });
    const change = h('p', { class: 'field-ok', 'aria-live': 'polite' });
    const help = h('p', { class: 'field-help', id: helpId }, `Bill: ${rupees(due)}. Enter the full amount the customer gave you.`);
    const close = () => {
      this.overlay.replaceChildren();
      this.render();
    };
    const check = (showEmpty: boolean): number | null => {
      const raw = input.value.trim().replace(/[₹,\s]/g, '');
      let msg = '';
      let value: number | null = null;
      if (raw === '') msg = showEmpty ? 'Enter the amount the customer gave you, in rupees.' : '';
      else if (!/^\d+(\.\d{1,2})?$/.test(raw)) msg = 'Use numbers only, for example 500.';
      else {
        value = Number(raw);
        if (value < due) msg = `That’s ${rupees(Math.round((due - value) * 100) / 100)} short of the ${rupees(due)} bill. Collect the full amount first.`;
        else if (value > due + 2000) msg = `${rupees(value)} looks too high for a ${rupees(due)} bill. Check the notes and enter it again.`;
      }
      error.textContent = msg;
      input.setAttribute('aria-invalid', msg ? 'true' : 'false');
      change.textContent = !msg && value !== null ? (value > due ? `Give back ${rupees(Math.round((value - due) * 100) / 100)} change.` : 'Exact amount, no change needed.') : '';
      return msg ? null : value;
    };
    input.addEventListener('input', () => check(false));
    const submit = h('button', { class: 'btn primary', type: 'submit' }, `Record ${rupees(due)} cash payment`);
    const form = h(
      'form',
      { class: 'sheet', 'aria-labelledby': `cash-title-${id}`, novalidate: true },
      h('h2', { id: `cash-title-${id}` }, 'Cash payment'),
      h('label', { for: `cash-${id}` }, 'Cash received (₹)'),
      input,
      help,
      error,
      change,
      h('div', { class: 'sheet-actions' }, submit, h('button', { class: 'btn ghost', type: 'button', onclick: close }, 'Cancel')),
    );
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const value = check(true);
      if (value === null) {
        input.focus();
        return;
      }
      close();
      void this.collect(id, 'cash');
    });
    form.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Escape') close();
    });
    this.overlay.replaceChildren(h('div', { class: 'scrim', onclick: close }), form);
    input.focus();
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
