import { OfflineError, type WebPulse } from '../sdk/index.ts';
import type { EarningsSummary, OrderDetail, OrderStatus, OrderSummary } from '../shared/types.ts';

export type AppMode = 'baseline' | 'reactive' | 'predictive';

export interface Read<T> {
  data: T;
  fromCache: boolean;
}

export interface MapImage {
  blob: Blob;
  quality: 'hd' | 'lite';
  fromCache: boolean;
}

export interface WriteResult {
  /** true when the write was queued locally instead of confirmed by the server */
  queued: boolean;
  /** resolves when the server has the write */
  synced: Promise<void>;
}

/** What the rider app needs from the network. Two implementations: plain fetch, and WebPulse. */
export interface Api {
  readonly mode: AppMode;
  orders(): Promise<Read<OrderSummary[]>>;
  order(id: string): Promise<Read<OrderDetail>>;
  setStatus(id: string, status: OrderStatus, actionId: string, extra?: Record<string, unknown>): Promise<WriteResult>;
  /** delivery map image; quality may follow the network */
  orderMap(id: string): Promise<MapImage>;
  uploadProof(id: string, photo: Blob, actionId: string): Promise<WriteResult>;
  pay(orderId: string, amount: number, method: 'upi' | 'cash', actionId: string): Promise<WriteResult>;
  track(event: string, actionId: string): Promise<WriteResult>;
  summary(local: () => EarningsSummary): Promise<{ value: EarningsSummary; where: 'remote' | 'local' }>;
  preparePhoto(photo: Blob): Promise<Blob>;
}

export class NetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NetworkError';
  }
}

const BASELINE_TIMEOUT = 10_000;

/** How most apps work today: every action waits for the server, failures surface to the user. */
export class BaselineApi implements Api {
  readonly mode = 'baseline' as const;
  private headers: Record<string, string>;

  constructor(session: string) {
    this.headers = { 'x-wp-session': session };
  }

  private async req<T>(method: string, url: string, body?: BodyInit, contentType?: string, timeout = BASELINE_TIMEOUT): Promise<T> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const headers: Record<string, string> = { ...this.headers };
      if (contentType) headers['Content-Type'] = contentType;
      const res = await fetch(url, { method, headers, body, signal: ctrl.signal, cache: 'no-store' });
      if (!res.ok) throw new NetworkError(`Server error ${res.status}`);
      return (await res.json()) as T;
    } catch (e) {
      if (e instanceof NetworkError) throw e;
      throw new NetworkError(ctrl.signal.aborted ? 'Request timed out' : 'Network error');
    } finally {
      clearTimeout(timer);
    }
  }

  private async write(method: string, url: string, body: BodyInit, contentType: string, timeout?: number): Promise<WriteResult> {
    await this.req(method, url, body, contentType, timeout);
    return { queued: false, synced: Promise.resolve() };
  }

  async orders() {
    return { data: await this.req<OrderSummary[]>('GET', '/api/orders'), fromCache: false };
  }
  async order(id: string) {
    return { data: await this.req<OrderDetail>('GET', `/api/orders/${id}`), fromCache: false };
  }
  setStatus(id: string, status: OrderStatus, actionId: string, extra: Record<string, unknown> = {}) {
    return this.write('POST', `/api/orders/${id}/status`, JSON.stringify({ status, actionId, ...extra }), 'application/json');
  }
  async orderMap(id: string): Promise<MapImage> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), BASELINE_TIMEOUT);
    try {
      const res = await fetch(`/api/orders/${id}/map?q=hd`, { headers: this.headers, signal: ctrl.signal, cache: 'no-store' });
      if (!res.ok) throw new NetworkError(`Server error ${res.status}`);
      return { blob: await res.blob(), quality: 'hd', fromCache: false };
    } catch (e) {
      if (e instanceof NetworkError) throw e;
      throw new NetworkError('Map could not load');
    } finally {
      clearTimeout(timer);
    }
  }
  uploadProof(id: string, photo: Blob, actionId: string) {
    return this.write('POST', `/api/orders/${id}/proof?actionId=${actionId}`, photo, photo.type || 'image/jpeg', 20_000);
  }
  pay(orderId: string, amount: number, method: 'upi' | 'cash', actionId: string) {
    return this.write('POST', '/api/payments', JSON.stringify({ orderId, amount, method, actionId }), 'application/json');
  }
  track(event: string, actionId: string) {
    return this.write('POST', '/api/events', JSON.stringify({ events: [{ event, at: Date.now() }], actionId }), 'application/json');
  }
  async summary() {
    return { value: await this.req<EarningsSummary>('GET', '/api/summary'), where: 'remote' as const };
  }
  async preparePhoto(photo: Blob) {
    return photo;
  }
}

/** The same app on WebPulse: durable writes, level-aware reads, proactive behaviour in predictive mode. */
export class PulseApi implements Api {
  readonly mode: AppMode;
  readonly pulse: WebPulse;

  constructor(pulse: WebPulse) {
    this.pulse = pulse;
    this.mode = pulse.mode;
  }

  private async read<T>(url: string): Promise<Read<T>> {
    try {
      const r = await this.pulse.get<T>(url);
      return { data: r.data, fromCache: r.source === 'cache' };
    } catch (e) {
      if (e instanceof OfflineError) throw new NetworkError('Offline, and this screen is not saved yet');
      throw new NetworkError('Network error');
    }
  }

  private async write(method: string, url: string, body: unknown, priority: 'critical' | 'normal' | 'background', label: string, key: string): Promise<WriteResult> {
    const handle = await this.pulse.send(method, url, body, { priority, label, key });
    return { queued: true, synced: handle.synced };
  }

  orders() {
    return this.read<OrderSummary[]>('/api/orders');
  }
  order(id: string) {
    return this.read<OrderDetail>(`/api/orders/${id}`);
  }
  setStatus(id: string, status: OrderStatus, actionId: string, extra: Record<string, unknown> = {}) {
    return this.write('POST', `/api/orders/${id}/status`, { status, actionId, ...extra }, status === 'delivered' ? 'critical' : 'normal', `${id} ${status}`, actionId);
  }
  async orderMap(id: string): Promise<MapImage> {
    const quality = this.pulse.mediaQuality() === 'high' ? 'hd' : 'lite';
    const other = quality === 'hd' ? 'lite' : 'hd';
    try {
      const r = await this.pulse.getBlob(mapUrl(id, quality));
      return { blob: r.blob, quality, fromCache: r.source === 'cache' };
    } catch {
      // Any saved copy is better than none.
      try {
        const r = await this.pulse.getBlob(mapUrl(id, other));
        return { blob: r.blob, quality: other, fromCache: r.source === 'cache' };
      } catch {
        throw new NetworkError('Map not saved for offline use');
      }
    }
  }
  uploadProof(id: string, photo: Blob, actionId: string) {
    return this.write('POST', `/api/orders/${id}/proof?actionId=${actionId}`, photo, 'normal', `${id} photo`, actionId);
  }
  pay(orderId: string, amount: number, method: 'upi' | 'cash', actionId: string) {
    return this.write('POST', '/api/payments', { orderId, amount, method, actionId }, 'critical', `${orderId} payment`, actionId);
  }
  track(event: string, actionId: string) {
    return this.write('POST', '/api/events', { events: [{ event, at: Date.now() }], actionId }, 'background', `analytics: ${event}`, actionId);
  }
  summary(local: () => EarningsSummary) {
    return this.pulse.compute('earnings summary', {
      local,
      remote: async () => {
        const r = await this.pulse.get<EarningsSummary>('/api/summary');
        if (r.source === 'cache') throw new Error('stale');
        return r.data;
      },
    });
  }
  preparePhoto(photo: Blob) {
    return this.pulse.prepareImage(photo);
  }
}

export const mapUrl = (id: string, q: 'hd' | 'lite') => `/api/orders/${id}/map?q=${q}`;
