import type { AppState } from '../types';

export interface StorageDriver {
  load: () => Promise<AppState | null>;
  save: (state: AppState) => Promise<void>;
  clear: () => Promise<void>;
}

interface StorageOptions {
  mode?: 'auto' | 'indexeddb' | 'localstorage';
}

const STORAGE_KEY = 'job-tracker-state';
const REVISION_KEY = 'job-tracker-revision';
const STORE_NAME = 'kv';
type Snapshot = AppState & { revision?: number };

export class StorageConflict extends Error {
  constructor() {
    super('Der Datenbestand wurde in einem anderen Tab geändert.');
  }
}

// Alte Daten haben keine Revision. Bei Gleichstand hat IndexedDB Vorrang.
const revision = (state: Snapshot | null) => state ? state.revision ?? 0 : -1;
const latest = (db: Snapshot | null, local: Snapshot | null) =>
  revision(local) > revision(db) ? local : db;

const readLocal = (): Snapshot | null | undefined => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    // Gesperrter localStorage darf eine funktionierende IndexedDB nicht blockieren.
    if (error instanceof DOMException && error.name === 'SecurityError') return undefined;
    throw error;
  }
};

const openDb = () => new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open('job-tracker-db', 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

// Vergleich und Änderung müssen innerhalb derselben Transaktion stattfinden.
const transact = async <T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore, current: Snapshot | null) => T
): Promise<T> => {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, mode);
      const store = transaction.objectStore(STORE_NAME);
      const request = store.get(STORAGE_KEY);
      let result: T;
      let failure: unknown;
      request.onsuccess = () => {
        try {
          result = action(store, request.result ?? null);
        } catch (error) {
          failure = error;
          transaction.abort();
        }
      };
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Transaktion abgebrochen'));
    });
  } finally {
    db.close();
  }
};

// Web Locks schließen den Wechsel zwischen IndexedDB und Ersatzspeicher mit ein.
const exclusive = async <T>(action: () => Promise<T>): Promise<T> =>
  globalThis.navigator?.locks ? await navigator.locks.request(STORAGE_KEY, action) : action();

export const createStorage = ({ mode = 'auto' }: StorageOptions = {}): StorageDriver => {
  const useDb = mode === 'indexeddb' || (mode === 'auto' && typeof globalThis.indexedDB?.open === 'function');
  let expected: number | undefined;

  const check = (actual: number) => {
    if (expected !== undefined && expected !== actual) throw new StorageConflict();
  };

  // Der kleine Marker schützt auch dann vor veralteten Tabs, wenn das Öffnen
  // der Datenbank vorübergehend scheitert und nur localStorage erreichbar ist.
  const localRevision = (local: Snapshot | null) =>
    Math.max(revision(local), Number(localStorage.getItem(REVISION_KEY) ?? -1));

  const write = async (state: AppState | null) => {
    const local = readLocal();
    if (local === undefined && (!useDb || !state)) throw new Error('localStorage ist gesperrt.');
    const next = (actual: number) => {
      check(actual);
      return Math.max(Date.now(), actual + 1);
    };

    if (useDb) {
      try {
        expected = await transact('readwrite', (store, db) => {
          const id = next(revision(latest(db, local ?? null)));
          if (state) store.put({ ...state, revision: id }, STORAGE_KEY);
          else store.delete(STORAGE_KEY);
          return state ? id : -1;
        });
      } catch (error) {
        if (!state || local === undefined || error instanceof StorageConflict) throw error;
        // Nur bei einem echten Schreibfehler auf localStorage ausweichen.
        saveLocal(state, next(localRevision(local)));
        return;
      }

      if (local) localStorage.removeItem(STORAGE_KEY);
      if (!state) {
        localStorage.removeItem(REVISION_KEY);
      } else if (local !== undefined) {
        try {
          localStorage.setItem(REVISION_KEY, String(expected));
        } catch {
          // Der Datenbestand wurde bereits in IndexedDB bestätigt.
        }
      }
      return;
    }

    saveLocal(state, next(localRevision(local ?? null)));
  };

  const saveLocal = (state: AppState | null, id: number) => {
    if (state) localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state, revision: id }));
    else localStorage.removeItem(STORAGE_KEY);
    expected = state ? id : -1;
  };

  return {
    load: () => exclusive(async () => {
      const local = readLocal();
      let current = local ?? null;
      if (useDb) {
        try {
          current = await transact('readonly', (_, db) => latest(db, local ?? null));
        } catch (error) {
          if (local === undefined || localRevision(local) > revision(local)) throw error;
        }
      } else if (local === undefined || localRevision(local) > revision(local)) {
        throw new Error('Der letzte Speicherstand ist nicht erreichbar.');
      }
      expected = revision(current);
      if (!current) return null;
      const { applications, tasks, settings } = current;
      return { applications, tasks, settings };
    }),
    save: (state) => exclusive(() => write(state)),
    clear: () => exclusive(() => write(null))
  };
};

export const storage = createStorage();
