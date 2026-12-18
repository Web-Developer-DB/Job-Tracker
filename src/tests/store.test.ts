import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppStore } from '../store/appStore';
import type { AppState } from '../types';
import type { StorageDriver } from '../services/storage';

const baseState: AppState = {
  applications: [],
  tasks: [],
  settings: {
    theme: 'dark',
    sort: 'createdAt',
    filterStatus: 'Alle',
    filterRange: 'all',
    search: '',
    weeklyGoal: 5
  }
};

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('app store', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('cancels pending auto-save when resetAll is called', async () => {
    const driver: StorageDriver = {
      load: vi.fn(async () => baseState),
      save: vi.fn(async () => undefined),
      clear: vi.fn(async () => undefined)
    };

    const store = createAppStore(driver);
    store.getState().addApplication({ company: 'Acme' });

    await store.getState().resetAll();
    vi.advanceTimersByTime(300);
    await flush();

    expect(driver.clear).toHaveBeenCalledTimes(1);
    expect(driver.save).not.toHaveBeenCalled();
  });

  it('persists weekly goal immediately', async () => {
    const saveMock = vi.fn<(state: AppState) => Promise<void>>(async () => undefined);
    const driver: StorageDriver = {
      load: vi.fn(async () => baseState),
      save: saveMock,
      clear: vi.fn(async () => undefined)
    };

    const store = createAppStore(driver);
    store.getState().setWeeklyGoal(9);
    await flush();

    expect(saveMock).toHaveBeenCalledTimes(1);
    const savedState = saveMock.mock.calls[0][0] as AppState;
    expect(savedState.settings.weeklyGoal).toBe(9);
  });

  it('flushes pending save on flushSave', async () => {
    const saveMock = vi.fn<(state: AppState) => Promise<void>>(async () => undefined);
    const driver: StorageDriver = {
      load: vi.fn(async () => baseState),
      save: saveMock,
      clear: vi.fn(async () => undefined)
    };

    const store = createAppStore(driver);
    store.getState().addApplication({ company: 'Acme' });
    expect(saveMock).toHaveBeenCalledTimes(0);

    await store.getState().flushSave();
    expect(saveMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(300);
    await flush();
    expect(saveMock).toHaveBeenCalledTimes(1);
  });

  it('hydrates missing weeklyGoal with default value', async () => {
    const legacyState = {
      applications: [],
      tasks: [],
      settings: {
        theme: 'light',
        sort: 'createdAt',
        filterStatus: 'Alle',
        filterRange: 'all',
        search: ''
      }
    } as unknown as AppState;

    const driver: StorageDriver = {
      load: vi.fn(async () => legacyState),
      save: vi.fn(async () => undefined),
      clear: vi.fn(async () => undefined)
    };

    const store = createAppStore(driver);
    await store.getState().hydrate();

    expect(store.getState().settings.weeklyGoal).toBe(5);
  });

  it('rejects invalid backup imports without mutating or persisting state', () => {
    const saveMock = vi.fn<(state: AppState) => Promise<void>>(async () => undefined);
    const driver: StorageDriver = {
      load: vi.fn(async () => baseState),
      save: saveMock,
      clear: vi.fn(async () => undefined)
    };

    const store = createAppStore(driver);
    store.getState().addApplication({ company: 'Acme' });
    const before = store.getState().applications;

    expect(() => store.getState().importBackup({ version: '1.0', data: {} })).toThrow(/invalid backup/i);

    expect(store.getState().applications).toBe(before);
    expect(saveMock).not.toHaveBeenCalled();
  });
});

describe('safe persistence', () => {
  it('does not write clean or unhydrated state on page hide', async () => {
    const driver = { load: async () => baseState, save: vi.fn(), clear: vi.fn() };
    const store = createAppStore(driver).getState();
    await store.flushSave();
    await store.hydrate();
    await store.flushSave();
    expect(driver.save).not.toHaveBeenCalled();
  });

  it('keeps unsaved changes exportable and reports a failed save until retry', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue(undefined);
    const store = createAppStore({ load: async () => baseState, save, clear: vi.fn() });
    store.getState().addApplication({ company: 'Retry' });
    await expect(store.getState().flushSave()).rejects.toThrow();
    expect(store.getState().storageError).toBeTruthy();
    expect(store.getState().exportBackup().data.applications[0].company).toBe('Retry');
    await store.getState().flushSave();
    expect(store.getState().storageError).toBeNull();
  });

  it('keeps the previous data when a reset or import cannot be persisted', async () => {
    const fail = async () => { throw new Error('offline'); };
    const store = createAppStore({ load: async () => baseState, save: fail, clear: fail });
    store.getState().addApplication({ company: 'Keep' });
    await expect(store.getState().importBackup(baseState)).rejects.toThrow();
    expect(store.getState().applications[0].company).toBe('Keep');
    await expect(store.getState().resetAll()).rejects.toThrow();
    expect(store.getState().applications[0].company).toBe('Keep');
  });

  it('does not flush the old data while an import is pending', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const store = createAppStore({ load: async () => baseState, save, clear: vi.fn() });
    store.getState().addApplication({ company: 'Old' });
    const imported = store.getState().importBackup(baseState);
    await store.getState().flushSave();
    await imported;
    expect(save).toHaveBeenCalledExactlyOnceWith(baseState);
    expect(store.getState().applications).toHaveLength(0);
  });
});
