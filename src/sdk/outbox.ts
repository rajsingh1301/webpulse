import type { RecordStore } from './store.ts';
import type { Priority } from './types.ts';

export interface OutboxItem {
  id: string;
  /** idempotency key sent to the server so a retried write is applied once */
  key: string;
  method: string;
  url: string;
  body: string | Blob | null;
  contentType: string | null;
  priority: Priority;
  label: string;
  createdAt: number;
  attempts: number;
  nextAt: number;
  bytes: number;
}

export type SendResult = 'ok' | 'retry' | 'fail';

const ORDER: Record<Priority, number> = { critical: 0, normal: 1, background: 2 };

export interface OutboxEvents {
  onSynced?(item: OutboxItem, ms: number): void;
  onFailed?(item: OutboxItem): void;
  onChange?(size: number): void;
}

/**
 * Durable, prioritised write queue. Items survive reloads (IndexedDB), are
 * sent critical-first, and carry an idempotency key so retries are safe.
 */
export class Outbox {
  private items = new Map<string, OutboxItem>();
  private draining: Promise<number> | null = null;
  private store: RecordStore<OutboxItem>;
  private send: (item: OutboxItem) => Promise<SendResult>;
  private events: OutboxEvents;
  private now: () => number;

  constructor(
    store: RecordStore<OutboxItem>,
    send: (item: OutboxItem) => Promise<SendResult>,
    events: OutboxEvents = {},
    now: () => number = Date.now,
  ) {
    this.store = store;
    this.send = send;
    this.events = events;
    this.now = now;
  }

  async load(): Promise<void> {
    try {
      for (const it of await this.store.all()) this.items.set(it.id, it);
    } catch {
      // storage unavailable; continue in memory
    }
    this.events.onChange?.(this.items.size);
  }

  get size(): number {
    return this.items.size;
  }

  count(priority?: Priority): number {
    if (!priority) return this.items.size;
    let n = 0;
    for (const it of this.items.values()) if (it.priority === priority) n++;
    return n;
  }

  list(): OutboxItem[] {
    return [...this.items.values()].sort(
      (a, b) => ORDER[a.priority] - ORDER[b.priority] || a.createdAt - b.createdAt,
    );
  }

  async enqueue(item: OutboxItem): Promise<void> {
    this.items.set(item.id, item);
    this.events.onChange?.(this.items.size);
    try {
      await this.store.put(item);
    } catch {
      // keep in memory
    }
  }

  /**
   * Send queued items in priority order, one at a time.
   * `force` ignores retry back-off (used for the pre-drop flush).
   * `maxPriority` limits which classes are sent (e.g. skip background traffic on a weak link).
   */
  drain(opts: { force?: boolean; maxPriority?: Priority } = {}): Promise<number> {
    if (this.draining) return this.draining;
    this.draining = this.run(opts).finally(() => {
      this.draining = null;
    });
    return this.draining;
  }

  get isDraining(): boolean {
    return this.draining !== null;
  }

  private async run(opts: { force?: boolean; maxPriority?: Priority }): Promise<number> {
    let sent = 0;
    const limit = ORDER[opts.maxPriority ?? 'background'];
    for (const item of this.list()) {
      if (ORDER[item.priority] > limit) continue;
      if (!opts.force && item.nextAt > this.now()) continue;
      if (!this.items.has(item.id)) continue;
      const started = this.now();
      let result: SendResult;
      try {
        result = await this.send(item);
      } catch {
        result = 'retry';
      }
      if (result === 'ok' || result === 'fail') {
        this.items.delete(item.id);
        await this.store.delete(item.id).catch(() => undefined);
        if (result === 'ok') {
          sent++;
          this.events.onSynced?.(item, this.now() - started);
        } else {
          this.events.onFailed?.(item);
        }
        this.events.onChange?.(this.items.size);
      } else {
        item.attempts += 1;
        const backoff = Math.min(30_000, 500 * 2 ** Math.min(item.attempts, 6));
        item.nextAt = this.now() + backoff * (0.75 + Math.random() * 0.5);
        await this.store.put(item).catch(() => undefined);
        // The link is not working: stop and let the next trigger resume.
        break;
      }
    }
    return sent;
  }

  async clear(): Promise<void> {
    this.items.clear();
    await this.store.clear().catch(() => undefined);
    this.events.onChange?.(0);
  }
}
