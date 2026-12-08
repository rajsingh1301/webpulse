/** JSON response cache on top of the Cache Storage API, with an in-memory fallback. */
export interface CachedEntry<T = unknown> {
  data: T;
  at: number;
}

export class ResponseCache {
  private name: string;
  private memory = new Map<string, CachedEntry>();
  private keys = new Set<string>();

  constructor(name: string) {
    this.name = name;
  }

  private get available(): boolean {
    return typeof caches !== 'undefined';
  }

  async get<T>(url: string): Promise<CachedEntry<T> | null> {
    const m = this.memory.get(url);
    if (m) return m as CachedEntry<T>;
    if (!this.available) return null;
    try {
      const c = await caches.open(this.name);
      const res = await c.match(url);
      if (!res) return null;
      const entry = (await res.json()) as CachedEntry<T>;
      this.memory.set(url, entry);
      this.keys.add(url);
      return entry;
    } catch {
      return null;
    }
  }

  async put(url: string, data: unknown, at: number): Promise<void> {
    const entry: CachedEntry = { data, at };
    this.memory.set(url, entry);
    this.keys.add(url);
    if (!this.available) return;
    try {
      const c = await caches.open(this.name);
      await c.put(url, new Response(JSON.stringify(entry), { headers: { 'content-type': 'application/json' } }));
    } catch {
      // quota or private mode: memory copy is enough for this session
    }
  }

  private blobs = new Map<string, { blob: Blob; at: number }>();

  async getBlob(url: string): Promise<{ blob: Blob; at: number } | null> {
    const m = this.blobs.get(url);
    if (m) return m;
    if (!this.available) return null;
    try {
      const c = await caches.open(this.name);
      const res = await c.match(url);
      if (!res) return null;
      const at = Number(res.headers.get('x-webpulse-at') ?? 0);
      const entry = { blob: await res.blob(), at };
      this.blobs.set(url, entry);
      this.keys.add(url);
      return entry;
    } catch {
      return null;
    }
  }

  async putBlob(url: string, blob: Blob, at: number): Promise<void> {
    this.blobs.set(url, { blob, at });
    this.keys.add(url);
    if (!this.available) return;
    try {
      const c = await caches.open(this.name);
      await c.put(url, new Response(blob, { headers: { 'content-type': blob.type || 'application/octet-stream', 'x-webpulse-at': String(at) } }));
    } catch {
      // memory copy is enough for this session
    }
  }

  has(url: string): boolean {
    return this.keys.has(url);
  }

  /** When this URL was last saved (ms since epoch); 0 if saved in an earlier session; null if not saved. */
  savedAt(url: string): number | null {
    const at = this.memory.get(url)?.at ?? this.blobs.get(url)?.at;
    if (at !== undefined) return at;
    return this.keys.has(url) ? 0 : null;
  }

  get size(): number {
    return this.keys.size;
  }

  async clear(): Promise<void> {
    this.memory.clear();
    this.blobs.clear();
    this.keys.clear();
    if (!this.available) return;
    try {
      await caches.delete(this.name);
    } catch {
      // ignore
    }
  }

  /** Load the key list so `has()` and `size` are right after a reload. */
  async warm(): Promise<void> {
    if (!this.available) return;
    try {
      const c = await caches.open(this.name);
      for (const req of await c.keys()) this.keys.add(new URL(req.url).pathname + new URL(req.url).search);
    } catch {
      // ignore
    }
  }
}
