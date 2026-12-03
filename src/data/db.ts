// Petit magasin clé/valeur sur IndexedDB (repli en mémoire si indisponible).
// Interface volontairement minimale pour pouvoir être remplacée plus tard
// par un vrai serveur (voir StorageAdapter).

export interface StorageAdapter {
  loadAll(): Promise<Array<[string, unknown]>>;
  put(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  clear(): Promise<void>;
}

const DB_NAME = 'leitner-cosy';
const STORE = 'kv';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export class IdbStorage implements StorageAdapter {
  private db: Promise<IDBDatabase>;
  constructor() {
    this.db = openDb();
  }
  private async tx(mode: IDBTransactionMode) {
    const db = await this.db;
    return db.transaction(STORE, mode).objectStore(STORE);
  }
  async loadAll() {
    const store = await this.tx('readonly');
    return new Promise<Array<[string, unknown]>>((resolve, reject) => {
      const out: Array<[string, unknown]> = [];
      const req = store.openCursor();
      req.onsuccess = () => {
        const c = req.result;
        if (c) {
          out.push([String(c.key), c.value]);
          c.continue();
        } else resolve(out);
      };
      req.onerror = () => reject(req.error);
    });
  }
  async put(key: string, value: unknown) {
    const store = await this.tx('readwrite');
    await new Promise<void>((res, rej) => {
      const r = store.put(value, key);
      r.onsuccess = () => res();
      r.onerror = () => rej(r.error);
    });
  }
  async del(key: string) {
    const store = await this.tx('readwrite');
    await new Promise<void>((res, rej) => {
      const r = store.delete(key);
      r.onsuccess = () => res();
      r.onerror = () => rej(r.error);
    });
  }
  async clear() {
    const store = await this.tx('readwrite');
    await new Promise<void>((res, rej) => {
      const r = store.clear();
      r.onsuccess = () => res();
      r.onerror = () => rej(r.error);
    });
  }
}

export class MemoryStorage implements StorageAdapter {
  private m = new Map<string, unknown>();
  async loadAll() {
    return [...this.m.entries()];
  }
  async put(k: string, v: unknown) {
    this.m.set(k, v);
  }
  async del(k: string) {
    this.m.delete(k);
  }
  async clear() {
    this.m.clear();
  }
}

export async function createStorage(): Promise<StorageAdapter> {
  try {
    if (!('indexedDB' in window)) throw new Error('no idb');
    const s = new IdbStorage();
    await s.loadAll();
    return s;
  } catch {
    console.warn('IndexedDB indisponible : données en mémoire seulement');
    return new MemoryStorage();
  }
}
