import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { createStorage, StorageConflict } from '../services/storage';
import type { AppState } from '../types';

const STORAGE_KEY = 'job-tracker-state';

const sampleState: AppState = {
  applications: [],
  tasks: [],
  settings: {
    theme: 'light',
    sort: 'createdAt',
    filterStatus: 'Alle',
    filterRange: 'all',
    search: '',
    weeklyGoal: 5
  }
};

describe('storage service', () => {
  beforeEach(async () => {
    localStorage.clear();
    await createStorage({ mode: 'indexeddb' }).clear();
  });

  it('saves and loads state via localStorage fallback', async () => {
    const storage = createStorage({ mode: 'localstorage' });
    await storage.save(sampleState);
    const loaded = await storage.load();
    expect(loaded).not.toBeNull();
    expect(loaded?.settings.theme).toBe('light');
  });

  it('loads localStorage fallback when IndexedDB has no state', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sampleState));

    const storage = createStorage({ mode: 'indexeddb' });
    const loaded = await storage.load();

    expect(loaded).toEqual(sampleState);
  });

  it('clears stored state', async () => {
    const storage = createStorage({ mode: 'localstorage' });
    await storage.save(sampleState);
    await storage.clear();
    const loaded = await storage.load();
    expect(loaded).toBeNull();
  });

  it('clears both IndexedDB and localStorage fallback data', async () => {
    const storage = createStorage({ mode: 'indexeddb' });
    await storage.save(sampleState);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sampleState));

    await storage.clear();

    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(await storage.load()).toBeNull();
  });
});

describe('storage failures and concurrent tabs', () => {
  const updated = { ...sampleState, settings: { ...sampleState.settings, weeklyGoal: 12 } };
  const failOpen = () => vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
    throw new Error('IndexedDB unavailable');
  });

  beforeEach(async () => {
    localStorage.clear();
    await createStorage().clear();
  });
  afterEach(() => vi.restoreAllMocks());

  it.each(['indexeddb', 'localstorage'] as const)('rejects stale writes and clears in %s', async (mode) => {
    const first = createStorage({ mode });
    const second = createStorage({ mode });
    await Promise.all([first.load(), second.load()]);
    await first.save(updated);
    await expect(second.save(sampleState)).rejects.toBeInstanceOf(StorageConflict);
    await expect(second.clear()).rejects.toBeInstanceOf(StorageConflict);
    expect(await second.load()).toEqual(updated);
  });

  it('only commits one of two concurrent changes based on the same revision', async () => {
    const a = createStorage();
    const b = createStorage();
    await Promise.all([a.load(), b.load()]);
    const results = await Promise.allSettled([a.save(sampleState), b.save(updated)]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
  });

  it('reads the newest fallback and removes it after successful recovery', async () => {
    const db = createStorage();
    await db.save(sampleState);
    failOpen();
    await db.save(updated);
    const reopened = createStorage();
    expect(await reopened.load()).toEqual(updated);
    await reopened.save(updated);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(await createStorage().load()).toEqual(updated);
  });

  it('does not silently clear on an IndexedDB failure', async () => {
    const db = createStorage();
    await db.save(sampleState);
    failOpen();
    await expect(db.clear()).rejects.toThrow();
    expect(await db.load()).toEqual(sampleState);
  });

  it('keeps IndexedDB usable when localStorage is blocked', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Access denied', 'SecurityError');
    });
    const db = createStorage();
    await db.load();
    await db.save(updated);
    expect(await createStorage().load()).toEqual(updated);
  });

  it('keeps an inaccessible newer database from being replaced by an empty state', async () => {
    await createStorage().save(updated);
    failOpen();
    await expect(createStorage().load()).rejects.toThrow();
    expect(await createStorage().load()).toEqual(updated);
  });

  it('rejects if both storage backends fail', async () => {
    failOpen();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('Storage full', 'QuotaExceededError');
    });
    await expect(createStorage().save(updated)).rejects.toThrow('Storage full');
  });

  it('falls back even if the transaction aborts after the put request succeeded', async () => {
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(function (
      this: IDBObjectStore, ...args: Parameters<typeof put>
    ) {
      const request = put.apply(this, args);
      request.addEventListener('success', () => this.transaction.abort());
      return request;
    });
    await createStorage().save(updated);
    expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull();
    expect(await createStorage().load()).toEqual(updated);
  });
});
