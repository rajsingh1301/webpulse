import { ResponseCache } from './cache.ts';
import { DeadZoneMemory, type DeadZoneSnapshot } from './deadzones.ts';
import { AMBER, Forecaster } from './forecaster.ts';
import { Outbox, type OutboxItem, type SendResult } from './outbox.ts';
import { createStore, kv } from './store.ts';
import { SyncScheduler, type SyncOptions, type SyncTaskInfo } from './scheduler.ts';
import type { Forecast, GeoFix, LedgerEntry, Level, Mode, Priority } from './types.ts';

export interface WebPulseOptions {
  /** 'predictive' (default) acts before drops; 'reactive' only reacts after failures. */
  mode?: Mode;
  /** Heartbeat endpoint. Must answer quickly with a tiny body. */
  pingUrl?: string;
  /** Extra headers for every request (e.g. auth or session). */
  headers?: Record<string, string>;
  /** Storage namespace, so several apps/sessions on one origin stay separate. */
  namespace?: string;
  /** Namespace for Dead-Zone Memory (defaults to `namespace`). Share it across sessions of one device. */
  memoryNamespace?: string;
  /** 'browser' uses navigator.geolocation; 'manual' expects setPosition(); 'off' disables Dead-Zone Memory input. */
  location?: 'browser' | 'manual' | 'off';
  probeTimeoutMs?: number;
}

export interface HistoryPoint {
  t: number;
  rtt: number | null;
  risk: number;
  level: Level;
}

export interface Transition {
  t: number;
  from: Level;
  to: Level;
  risk: number;
  etaSec: number | null;
}

export interface PulseState {
  mode: Mode;
  level: Level;
  forecast: Forecast | null;
  outbox: { size: number; critical: number; background: number };
  cacheEntries: number;
  deadZones: number;
  ledger: LedgerEntry[];
  history: HistoryPoint[];
  bytesSaved: number;
  /** periodic sync tasks and their current interval (null = paused) */
  sync: SyncTaskInfo[];
}

/** A URL to save for offline use: JSON by default, or a binary file (image, etc.). */
export type PrefetchItem = string | { url: string; as: 'blob' };

export interface BlobResult {
  blob: Blob;
  source: 'network' | 'cache';
}

export interface ReadResult<T> {
  data: T;
  source: 'network' | 'cache';
  /** age of the cached copy in ms (0 for network) */
  age: number;
}

export interface WriteHandle {
  id: string;
  /** resolves when the server has acknowledged the write */
  synced: Promise<void>;
}

export class OfflineError extends Error {
  constructor(message = 'No network and nothing cached') {
    super(message);
    this.name = 'OfflineError';
  }
}

const TIMEOUTS: Record<Level, number> = { green: 8000, amber: 4000, red: 2500, offline: 0 };
const PROBE_INTERVAL: Record<Level, number> = { green: 2000, amber: 1000, red: 1000, offline: 1000 };
const COMPRESS_MIN_BYTES = 1024;
/** keepReady() refreshes are optional: give up quickly rather than hold the link. */
const READY_TIMEOUT_MS = 3000;

const uid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/**
 * WebPulse: forecasts short-term connectivity drops from live RTT probes and
 * remembered dead zones, then acts before the drop: flushes critical writes,
 * prefetches what the user will need, shrinks payloads and switches reads to
 * cache-first.
 */
export class WebPulse {
  readonly mode: Mode;
  readonly memory: DeadZoneMemory;
  private forecaster: Forecaster;
  private outbox: Outbox;
  private cache: ResponseCache;
  private opts: Required<Omit<WebPulseOptions, 'headers' | 'memoryNamespace'>> & { headers: Record<string, string> };
  private listeners = new Set<() => void>();
  private state: PulseState;
  private ledger: LedgerEntry[] = [];
  private history: HistoryPoint[] = [];
  private prefetchers: Array<() => PrefetchItem[]> = [];
  private readySets: Array<{ fn: () => PrefetchItem[]; everyMs: number }> = [];
  private readyBusy = false;
  private scheduler: SyncScheduler;
  private waiters = new Map<string, { resolve: () => void }>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private geoWatch: number | null = null;
  private bytesSaved = 0;
  private memoryKey: string;
  readonly transitions: Transition[] = [];

  constructor(options: WebPulseOptions = {}) {
    this.opts = {
      mode: options.mode ?? 'predictive',
      pingUrl: options.pingUrl ?? '/pulse/ping',
      headers: options.headers ?? {},
      namespace: options.namespace ?? 'default',
      location: options.location ?? 'off',
      probeTimeoutMs: options.probeTimeoutMs ?? 2500,
    };
    this.mode = this.opts.mode;
    this.memoryKey = `webpulse:${options.memoryNamespace ?? this.opts.namespace}:deadzones`;
    this.memory = new DeadZoneMemory(kv.get<DeadZoneSnapshot>(this.memoryKey));
    this.forecaster = new Forecaster({ predictive: this.mode === 'predictive', memory: this.memory });
    this.cache = new ResponseCache(`webpulse:${this.opts.namespace}`);
    this.outbox = new Outbox(createStore<OutboxItem>(`webpulse:${this.opts.namespace}`, 'outbox'), (it) => this.transmit(it), {
      onSynced: (it, ms) => {
        if (it.priority !== 'background') this.log('sync', `Synced "${it.label}" (${ms} ms)`);
        this.waiters.get(it.id)?.resolve();
        this.waiters.delete(it.id);
      },
      onFailed: (it) => {
        this.log('sync', `Server rejected "${it.label}"`);
        this.waiters.get(it.id)?.resolve();
        this.waiters.delete(it.id);
      },
      onChange: () => this.emit(),
    });
    this.scheduler = new SyncScheduler(this.mode, () => this.emit());
    this.state = this.snapshot();
  }

  // ---------------------------------------------------------------- lifecycle

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    await Promise.all([this.outbox.load(), this.cache.warm()]);
    if (this.opts.location === 'browser') this.watchBrowserLocation();
    this.log('level', this.mode === 'predictive' ? 'WebPulse started (predictive)' : 'WebPulse started (reactive)');
    this.scheduler.start(this.level);
    this.loop();
  }

  stop(): void {
    this.running = false;
    this.scheduler.stop();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.geoWatch !== null && typeof navigator !== 'undefined') navigator.geolocation?.clearWatch(this.geoWatch);
    this.geoWatch = null;
  }

  // ---------------------------------------------------------------- state

  get level(): Level {
    return this.forecaster.currentLevel;
  }

  getState = (): PulseState => this.state;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  /**
   * Periodic sync (e.g. "check for new orders") whose frequency follows the forecast:
   * normal rate when healthy, one immediate run when a drop is predicted then a slower rate,
   * paused when the drop is imminent or the device is offline, and an immediate catch-up on recovery.
   */
  every(name: string, run: () => Promise<unknown> | unknown, opts?: SyncOptions): () => void {
    const off = this.scheduler.add(name, run, opts);
    this.emit();
    return () => {
      off();
      this.emit();
    };
  }

  /** Media quality to request right now: full quality on a healthy link, light versions when a drop is near. */
  mediaQuality(): 'high' | 'low' {
    return this.mode === 'predictive' && this.level !== 'green' ? 'low' : 'high';
  }

  /** Register a function that lists URLs the user is likely to need next. Called when a drop is predicted. */
  onPrefetch(fn: () => PrefetchItem[]): () => void {
    this.prefetchers.push(fn);
    return () => {
      this.prefetchers = this.prefetchers.filter((f) => f !== fn);
    };
  }

  /**
   * Keep a few URLs saved at all times while the network is healthy, so even a drop that gives
   * no warning (a lift door, a sudden cut) finds them in the cache. Keep the list short, like the
   * next screen or two: each item is saved again at most once per `everyMs` (default 60 s).
   * Works in both modes, because it does not rely on prediction.
   */
  keepReady(fn: () => PrefetchItem[], opts: { everyMs?: number } = {}): () => void {
    const entry = { fn, everyMs: opts.everyMs ?? 60_000 };
    this.readySets.push(entry);
    void this.refreshReady();
    return () => {
      this.readySets = this.readySets.filter((e) => e !== entry);
    };
  }

  setPosition(fix: GeoFix): void {
    this.forecaster.pushFix(fix);
  }

  async reset(): Promise<void> {
    this.memory.clear();
    kv.remove(this.memoryKey);
    await Promise.all([this.outbox.clear(), this.cache.clear()]);
    this.ledger = [];
    this.history = [];
    this.bytesSaved = 0;
    this.transitions.length = 0;
    this.forecaster.tracker.reset();
    this.emit();
  }

  // ---------------------------------------------------------------- reads

  /** Level-aware JSON GET. Falls back to (or starts from) the cache depending on the forecast. */
  async get<T>(url: string): Promise<ReadResult<T>> {
    const level = this.level;
    const cached = await this.cache.get<T>(url);
    if (level === 'offline') {
      if (cached) return { data: cached.data, source: 'cache', age: Date.now() - cached.at };
      throw new OfflineError();
    }
    if (this.mode === 'predictive' && level === 'red' && cached) {
      void this.refresh(url, TIMEOUTS.red);
      return { data: cached.data, source: 'cache', age: Date.now() - cached.at };
    }
    const timeout = this.mode === 'predictive' ? TIMEOUTS[level] : TIMEOUTS.green;
    try {
      const data = await this.fetchJson<T>(url, timeout);
      return { data, source: 'network', age: 0 };
    } catch (err) {
      if (cached) {
        this.log('cache', `Served ${shortUrl(url)} from cache`);
        return { data: cached.data, source: 'cache', age: Date.now() - cached.at };
      }
      throw err;
    }
  }

  /** Binary GET (images, files) with the same level-aware strategy as get(). */
  async getBlob(url: string): Promise<BlobResult> {
    const level = this.level;
    const cached = await this.cache.getBlob(url);
    if (level === 'offline' || (this.mode === 'predictive' && level === 'red')) {
      if (cached) return { blob: cached.blob, source: 'cache' };
      if (level === 'offline') throw new OfflineError();
    }
    const timeout = this.mode === 'predictive' ? TIMEOUTS[level] || TIMEOUTS.red : TIMEOUTS.green;
    try {
      return { blob: await this.fetchBlob(url, timeout), source: 'network' };
    } catch (err) {
      if (cached) return { blob: cached.blob, source: 'cache' };
      throw err;
    }
  }

  /** Warm the cache for these URLs now. Returns how many were fetched. */
  async prefetch(items: PrefetchItem[], timeout = 4000): Promise<number> {
    let n = 0;
    const seen = new Set<string>();
    const queue = items.filter((it) => {
      const u = typeof it === 'string' ? it : it.url;
      if (seen.has(u)) return false;
      seen.add(u);
      return true;
    });
    const worker = async () => {
      while (queue.length) {
        const it = queue.shift() as PrefetchItem;
        try {
          if (typeof it === 'string') await this.fetchJson(it, timeout);
          else await this.fetchBlob(it.url, timeout);
          n++;
        } catch {
          // best effort
        }
      }
    };
    await Promise.all([worker(), worker()]);
    return n;
  }

  // ---------------------------------------------------------------- writes

  /**
   * Durable write. The UI can treat it as done immediately: it is persisted,
   * sent in priority order and retried safely with an idempotency key.
   */
  async send(
    method: string,
    url: string,
    body: unknown,
    opts: { priority?: Priority; label?: string; key?: string } = {},
  ): Promise<WriteHandle> {
    const id = uid();
    let payload: string | Blob | null;
    let contentType: string | null;
    if (body === null || body === undefined) {
      payload = null;
      contentType = null;
    } else if (typeof Blob !== 'undefined' && body instanceof Blob) {
      payload = body;
      contentType = body.type || 'application/octet-stream';
    } else {
      payload = JSON.stringify(body);
      contentType = 'application/json';
    }
    const item: OutboxItem = {
      id,
      key: opts.key ?? id,
      method,
      url,
      body: payload,
      contentType,
      priority: opts.priority ?? 'normal',
      label: opts.label ?? `${method} ${shortUrl(url)}`,
      createdAt: Date.now(),
      attempts: 0,
      nextAt: 0,
      bytes: payload === null ? 0 : typeof payload === 'string' ? payload.length : payload.size,
    };
    const synced = new Promise<void>((resolve) => this.waiters.set(id, { resolve }));
    await this.outbox.enqueue(item);
    const level = this.level;
    if (item.priority === 'background' && this.mode === 'predictive' && level !== 'green') {
      this.log('queue', `Deferred "${item.label}" until the network is healthy`);
    } else if (level === 'offline') {
      this.log('queue', `Queued "${item.label}" (offline)`);
    }
    void this.kick();
    return { id, synced };
  }

  /** Shrink an image when the network is at risk. Returns the original otherwise. */
  async prepareImage(blob: Blob): Promise<Blob> {
    const atRisk = this.mode === 'predictive' && this.level !== 'green';
    if (!atRisk) return blob;
    try {
      const small = await downscale(blob, 640, 0.55);
      if (small.size < blob.size) {
        this.bytesSaved += blob.size - small.size;
        this.log('media', `Photo ${kb(blob.size)} → ${kb(small.size)} (network at risk)`);
        return small;
      }
    } catch {
      // no canvas support: keep original
    }
    return blob;
  }

  /** Run a computation on the server when the link is healthy, on the device when it is not. */
  async compute<T>(label: string, impl: { local: () => T | Promise<T>; remote: () => Promise<T> }): Promise<{ value: T; where: 'remote' | 'local' }> {
    const level = this.level;
    const preferLocal = level === 'offline' || (this.mode === 'predictive' && level !== 'green');
    if (!preferLocal) {
      try {
        return { value: await impl.remote(), where: 'remote' };
      } catch {
        // fall through to local
      }
    }
    const value = await impl.local();
    this.log('compute', preferLocal ? `Computed ${label} on the phone (${level === 'offline' ? 'offline' : 'network at risk'})` : `Server didn't answer: computed ${label} on the phone`);
    return { value, where: 'local' };
  }

  // ---------------------------------------------------------------- internals

  private loop(): void {
    if (!this.running) return;
    void this.probe().finally(() => {
      if (!this.running) return;
      // After a failed probe, check again quickly: confirming "offline" sooner helps everything else.
      const lastFailed = this.forecaster.tracker.consecutiveTimeouts > 0;
      this.timer = setTimeout(() => this.loop(), lastFailed ? 300 : PROBE_INTERVAL[this.level]);
    });
  }

  private async probe(): Promise<void> {
    const started = performance.now();
    let rtt: number | null = null;
    try {
      const res = await this.rawFetch(`${this.opts.pingUrl}?t=${Date.now()}`, { method: 'GET', cache: 'no-store' }, this.opts.probeTimeoutMs);
      await res.arrayBuffer();
      if (res.ok) rtt = performance.now() - started;
    } catch {
      rtt = null;
    }
    this.observe(rtt, 'probe');
    if (this.outbox.size && this.level !== 'offline') void this.kick();
    void this.refreshReady();
  }

  /** Save the keepReady() items that are missing or older than their interval. Healthy link only. */
  private async refreshReady(): Promise<void> {
    if (this.readyBusy || !this.running || this.level !== 'green' || !this.readySets.length) return;
    // Don't add traffic to a link that is already starting to slide: the user's own requests come first.
    if (this.mode === 'predictive' && (this.state.forecast?.risk ?? 0) >= AMBER / 2) return;
    this.readyBusy = true;
    try {
      const now = Date.now();
      let missing = 0;
      const due = this.readySets.flatMap((e) => {
        let items: PrefetchItem[] = [];
        try {
          items = e.fn();
        } catch {
          items = [];
        }
        return items.filter((it) => {
          const at = this.cache.savedAt(typeof it === 'string' ? it : it.url);
          if (at === null) missing++;
          return at === null || now - at >= e.everyMs;
        });
      });
      if (!due.length) return;
      const n = await this.prefetch(due, READY_TIMEOUT_MS);
      const added = Math.min(n, missing);
      if (added) this.log('prefetch', `Kept ${added} next screen${added > 1 ? 's' : ''} ready offline`);
    } finally {
      this.readyBusy = false;
    }
  }

  private lastGoodAt = 0;

  private observe(rtt: number | null, source: 'probe' | 'fetch'): void {
    const prev = this.level;
    const now = Date.now();
    if (rtt !== null) this.lastGoodAt = now;
    const fc = this.forecaster.pushSample({ t: now, rtt, source });
    this.history.push({ t: now, rtt, risk: fc.risk, level: fc.level });
    if (this.history.length > 150) this.history.shift();
    this.state = this.snapshot(fc);
    if (fc.level !== prev) this.onLevelChange(prev, fc);
    this.emit();
  }

  private onLevelChange(from: Level, fc: Forecast): void {
    const to = fc.level;
    this.transitions.push({ t: fc.t, from, to, risk: fc.risk, etaSec: fc.etaSec });
    this.adaptSync(from, to);
    if (to === 'offline') {
      this.log('level', 'Connection lost');
      // The link died between the last good probe and now: remember where that was.
      const pos = this.forecaster.positionAt(this.lastGoodAt || Date.now());
      if (this.mode === 'predictive' && pos && Date.now() - pos.t < 15_000) {
        const cell = this.memory.recordDrop(pos);
        kv.set(this.memoryKey, this.memory.snapshot());
        this.log('memory', `Remembered dead zone ${cell}`);
      }
      return;
    }
    if (from === 'offline') {
      this.log('level', `Back online (${to})`);
      void this.kick();
      return;
    }
    if (this.mode !== 'predictive') return;
    if (to === 'green') {
      this.log('level', 'Network healthy again');
      void this.kick();
      return;
    }
    if (from === 'green') {
      const why = fc.reasons[0] ? ` — ${fc.reasons[0]}` : '';
      this.log('level', `Drop predicted${fc.etaSec ? ` in ~${fc.etaSec}s` : ''}${why}`);
      void this.prepareForDrop();
    } else if (to === 'red') {
      this.log('level', 'Drop imminent: switching reads to cache-first');
      void this.kick();
    }
  }

  /** Re-plan periodic sync for the new level and say what changed. */
  private adaptSync(from: Level, to: Level): void {
    const ranNow = this.scheduler.setLevel(from, to);
    const tasks = this.scheduler.info();
    if (!tasks.length) return;
    const names = tasks.map((t) => `"${t.name}"`).join(', ');
    const every = tasks[0].everyMs;
    const rate = every === null ? 'paused' : `every ${Math.round(every / 1000)} s`;
    let why = '';
    if (ranNow && to === 'amber') why = 'synced now before the drop, then ';
    else if (ranNow) why = 'caught up now, then ';
    if (every === null && ranNow) this.log('sync', `Sync ${names}: caught up now, paused until the link is stable`);
    else if (every === null) this.log('sync', `Sync ${names} paused (${to === 'offline' ? 'offline' : 'drop imminent'})`);
    else if (ranNow || from === 'red' || from === 'offline' || to === 'amber') this.log('sync', `Sync ${names}: ${why}${rate}`);
  }

  /** The proactive part: everything we want done before the link dies. */
  private async prepareForDrop(): Promise<void> {
    const pending = this.outbox.count('critical') + this.outbox.count('normal');
    if (pending) {
      this.log('flush', `Flushing ${pending} pending write${pending > 1 ? 's' : ''} before the drop`);
      await this.outbox.drain({ force: true, maxPriority: 'normal' });
    }
    const deferred = this.outbox.count('background');
    if (deferred) this.log('queue', `Holding ${deferred} background request${deferred > 1 ? 's' : ''}`);
    const items = this.prefetchers.flatMap((f) => {
      try {
        return f();
      } catch {
        return [];
      }
    });
    if (items.length) {
      const n = await this.prefetch(items, TIMEOUTS.amber);
      if (n) this.log('prefetch', `Saved ${n} screen${n > 1 ? 's' : ''} & images for offline use`);
    }
  }

  /** Drain the outbox with what the current level allows. */
  private kick(): Promise<number> {
    const level = this.level;
    if (level === 'offline') return Promise.resolve(0);
    let maxPriority: Priority = 'background';
    if (this.mode === 'predictive') maxPriority = level === 'green' ? 'background' : level === 'amber' ? 'normal' : 'critical';
    return this.outbox.drain({ maxPriority });
  }

  private async transmit(item: OutboxItem): Promise<SendResult> {
    if (this.level === 'offline') return 'retry';
    const headers: Record<string, string> = { ...this.opts.headers, 'Idempotency-Key': item.key };
    let body: BodyInit | null = item.body;
    if (item.contentType) headers['Content-Type'] = item.contentType;
    if (
      this.mode === 'predictive' &&
      this.level !== 'green' &&
      typeof item.body === 'string' &&
      item.body.length >= COMPRESS_MIN_BYTES &&
      typeof CompressionStream !== 'undefined'
    ) {
      const gz = await gzip(item.body);
      if (gz.size < item.body.length) {
        body = gz;
        headers['Content-Encoding'] = 'gzip';
        this.bytesSaved += item.body.length - gz.size;
        this.log('compress', `Compressed "${item.label}" ${kb(item.body.length)} → ${kb(gz.size)}`);
      }
    }
    const timeout = 10_000 + item.bytes / 40;
    try {
      const res = await this.rawFetch(item.url, { method: item.method, headers, body }, timeout);
      await res.arrayBuffer().catch(() => undefined);
      if (res.ok) return 'ok';
      if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) return 'fail';
      return 'retry';
    } catch {
      this.observe(null, 'fetch');
      return 'retry';
    }
  }

  private async fetchJson<T>(url: string, timeout: number): Promise<T> {
    const started = performance.now();
    let res: Response;
    try {
      res = await this.rawFetch(url, { method: 'GET', headers: this.opts.headers, cache: 'no-store' }, timeout);
    } catch (err) {
      this.observe(null, 'fetch');
      throw err;
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (text.length < 8192) this.observe(performance.now() - started, 'fetch');
    const data = JSON.parse(text) as T;
    await this.cache.put(url, data, Date.now());
    return data;
  }

  private async rawFetch(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.max(1, timeoutMs));
    try {
      const headers = { ...this.opts.headers, ...(init.headers as Record<string, string> | undefined) };
      return await fetch(url, { ...init, headers, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetchBlob(url: string, timeout: number): Promise<Blob> {
    let res: Response;
    try {
      res = await this.rawFetch(url, { method: 'GET', headers: this.opts.headers, cache: 'no-store' }, timeout);
    } catch (err) {
      this.observe(null, 'fetch');
      throw err;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    await this.cache.putBlob(url, blob, Date.now());
    return blob;
  }

  private async refresh(url: string, timeout: number): Promise<void> {
    try {
      await this.fetchJson(url, timeout);
    } catch {
      // stale copy already served
    }
  }

  private watchBrowserLocation(): void {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    this.geoWatch = navigator.geolocation.watchPosition(
      (p) =>
        this.setPosition({
          t: Date.now(),
          lat: p.coords.latitude,
          lon: p.coords.longitude,
          speed: p.coords.speed,
          heading: p.coords.heading,
        }),
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 5000 },
    );
  }

  private log(kind: LedgerEntry['kind'], text: string): void {
    this.ledger.unshift({ t: Date.now(), kind, text });
    if (this.ledger.length > 60) this.ledger.pop();
    this.state = this.snapshot(this.state.forecast);
    this.emit();
  }

  private snapshot(forecast: Forecast | null = null): PulseState {
    return {
      mode: this.mode,
      level: this.forecaster.currentLevel,
      forecast,
      outbox: {
        size: this.outbox?.size ?? 0,
        critical: this.outbox?.count('critical') ?? 0,
        background: this.outbox?.count('background') ?? 0,
      },
      cacheEntries: this.cache?.size ?? 0,
      deadZones: this.memory.size,
      ledger: this.ledger,
      history: this.history,
      bytesSaved: this.bytesSaved,
      sync: this.scheduler?.info() ?? [],
    };
  }

  private emit(): void {
    this.state = this.snapshot(this.state.forecast);
    for (const fn of this.listeners) fn();
  }
}

export function createWebPulse(options?: WebPulseOptions): WebPulse {
  return new WebPulse(options);
}

// ---------------------------------------------------------------- helpers

export async function gzip(text: string): Promise<Blob> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).blob();
}

async function downscale(blob: Blob, maxDim: number, quality: number): Promise<Blob> {
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  return canvas.convertToBlob({ type: 'image/webp', quality });
}

function kb(bytes: number): string {
  return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
}

function shortUrl(url: string): string {
  return url.replace(/^https?:\/\/[^/]+/, '').split('?')[0];
}
