/**
 * Tiny persistence layer: IndexedDB when available, in-memory otherwise.
 * Values may contain Blobs (IndexedDB stores them natively).
 */
export interface RecordStore<T extends { id: string }> {
  all(): Promise<T[]>;
  put(v: T): Promise<void>;
  delete(id: string): Promise<void>;
  clear(): Promise<void>;
}

export class MemoryStore<T extends { id: string }> implements RecordStore<T> {
  private map = new Map<string, T>();
  async all(): Promise<T[]> {
    return [...this.map.values()];
  }
  async put(v: T): Promise<void> {
    this.map.set(v.id, v);
  }
  async delete(id: string): Promise<void> {
    this.map.delete(id);
  }
  async clear(): Promise<void> {
    this.map.clear();
  }
}

export class IdbStore<T extends { id: string }> implements RecordStore<T> {
  private db: Promise<IDBDatabase>;
  private name: string;

  constructor(dbName: string, storeName: string) {
    this.name = storeName;
    this.db = new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(storeName)) req.result.createObjectStore(storeName, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  private async tx<R>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<R>): Promise<R> {
    const db = await this.db;
    return new Promise<R>((resolve, reject) => {
      const t = db.transaction(this.name, mode);
      const req = fn(t.objectStore(this.name));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  all(): Promise<T[]> {
    return this.tx('readonly', (s) => s.getAll() as IDBRequest<T[]>);
  }
  async put(v: T): Promise<void> {
    await this.tx('readwrite', (s) => s.put(v));
  }
  async delete(id: string): Promise<void> {
    await this.tx('readwrite', (s) => s.delete(id));
  }
  async clear(): Promise<void> {
    await this.tx('readwrite', (s) => s.clear());
  }
}

export function createStore<T extends { id: string }>(dbName: string, storeName: string): RecordStore<T> {
  try {
    if (typeof indexedDB !== 'undefined') return new IdbStore<T>(dbName, storeName);
  } catch {
    // fall through
  }
  return new MemoryStore<T>();
}

/** Small JSON key-value helper over localStorage that never throws. */
export const kv = {
  get<T>(key: string): T | null {
    try {
      const raw = globalThis.localStorage?.getItem(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  },
  set(key: string, value: unknown): void {
    try {
      globalThis.localStorage?.setItem(key, JSON.stringify(value));
    } catch {
      // storage full or unavailable: memory only
    }
  },
  remove(key: string): void {
    try {
      globalThis.localStorage?.removeItem(key);
    } catch {
      // ignore
    }
  },
};
