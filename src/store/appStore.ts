import { create, type StateCreator } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { AppState, BackupFile, FilterSettings, JobApplication, NewApplication, Task, ThemeMode } from '../types';
import {
  addApplication,
  addTask,
  buildBackup,
  changeStatus,
  createApplication,
  createTask,
  defaultState,
  deleteApplication,
  deleteTask,
  isRestorableBackup,
  restoreBackup,
  updateApplication,
  updateTask
} from '../services/logic';
import { storage, StorageConflict, type StorageDriver } from '../services/storage';
import { applyTheme, resolveInitialTheme } from '../services/theme';

// Zustand-Slice: alle Daten + Aktionen der App.
export interface AppStoreState extends AppState {
  isHydrated: boolean;
  isReplacing: boolean;
  storageError: string | null;
  hydrate: () => Promise<void>;
  flushSave: () => Promise<void>;
  addApplication: (data: NewApplication) => void;
  updateApplication: (id: string, patch: Partial<JobApplication>) => void;
  deleteApplication: (id: string) => void;
  changeStatus: (id: string, status: JobApplication['status']) => void;
  addTask: (data: Partial<Task>) => void;
  updateTask: (id: string, patch: Partial<Task>) => void;
  deleteTask: (id: string) => void;
  setFilters: (filters: FilterSettings) => void;
  setTheme: (theme: ThemeMode) => void;
  setWeeklyGoal: (goal: number) => void;
  exportBackup: () => BackupFile;
  importBackup: (backup: unknown) => Promise<void>;
  resetAll: () => Promise<void>;
}

const clampWeeklyGoal = (goal: number): number => {
  const normalized = Math.round(goal);
  if (!Number.isFinite(normalized)) return defaultState.settings.weeklyGoal;
  return Math.min(30, Math.max(1, normalized));
};

// Erstellt den Store. Optional kann ein anderer Storage-Treiber übergeben werden.
const createState = (driver: StorageDriver = storage): StateCreator<AppStoreState> => {
  let saveTimeout: ReturnType<typeof setTimeout> | undefined;
  const clearScheduledSave = () => {
    if (!saveTimeout) return;
    clearTimeout(saveTimeout);
    saveTimeout = undefined;
  };

  let dirty = false;
  let pending: Promise<void> = Promise.resolve();
  let loading: Promise<void> | undefined;

  // Änderungen in Reihenfolge schreiben. Ein Fehler darf die Warteschlange
  // nicht sperren, muss aber im Tab bis zum nächsten Erfolg sichtbar bleiben.
  const enqueue = (operation: () => Promise<void>) => {
    const result = pending.then(operation);
    pending = result.catch(() => undefined);
    return result;
  };

  return (set, get): AppStoreState => {
    const report = (error: unknown) => {
      set({ storageError: error instanceof StorageConflict
        ? 'Ein anderer Tab hat die Daten geändert. Lokale Änderungen sind ungespeichert. Sichere sie vor dem Neuladen als Backup.'
        : 'Speichervorgang fehlgeschlagen. Sichere deine Daten als Backup und prüfe den verfügbaren Speicher.' });
    };

    const flushSave = async () => {
      clearScheduledSave();
      if (!dirty || get().isReplacing) return pending;
      dirty = false;
      const snapshot = pickAppState(get());
      await enqueue(async () => {
        try {
          await driver.save(snapshot);
          set({ storageError: null });
        } catch (error) {
          dirty = true;
          report(error);
          throw error;
        }
      });
    };

    const change = (patch: Partial<AppState>, immediate = false) => {
      clearScheduledSave();
      dirty = true;
      set(patch);
      const save = () => void flushSave().catch(() => undefined);
      if (immediate) save();
      else saveTimeout = setTimeout(save, 250);
    };

    const replace = async (data: AppState | null) => {
      if (get().isReplacing) throw new Error('Daten werden bereits ersetzt.');
      set({ isReplacing: true });
      clearScheduledSave();
      try {
        await enqueue(() => data ? driver.save(data) : driver.clear());
        dirty = false;
        const next = data ?? defaultState;
        applyTheme(next.settings.theme);
        set({ ...next, isHydrated: true, storageError: null });
      } catch (error) {
        report(error);
        throw error;
      } finally {
        set({ isReplacing: false });
      }
    };

    const load = async () => {
      try {
        const stored = await driver.load();
        if (stored && !isRestorableBackup(stored)) throw new Error('Ungültiger Datenbestand');
        const restored = stored ? restoreBackup(stored) : defaultState;
        const theme = resolveInitialTheme(restored.settings.theme);
        applyTheme(theme);
        set({ ...restored, settings: { ...restored.settings, theme }, isHydrated: true, storageError: null });
      } catch {
        set({ storageError: 'Lokale Daten konnten nicht geladen werden. Bitte prüfe den Browser-Speicher und lade die Seite neu.' });
      }
    };

    return {
      ...defaultState,
      isHydrated: false,
      isReplacing: false,
      storageError: null,
      flushSave,
      hydrate: () => loading ??= load(),
      addApplication: (data) => change({ applications: addApplication(get().applications, createApplication(data)) }),
      updateApplication: (id, patch) => change({ applications: updateApplication(get().applications, id, patch) }),
      deleteApplication: (id) => change({
        applications: deleteApplication(get().applications, id),
        tasks: get().tasks.filter((task) => task.applicationId !== id)
      }),
      changeStatus: (id, status) => change({ applications: changeStatus(get().applications, id, status) }),
      addTask: (data) => change({ tasks: addTask(get().tasks, createTask(data)) }),
      updateTask: (id, patch) => change({ tasks: updateTask(get().tasks, id, patch) }),
      deleteTask: (id) => change({ tasks: deleteTask(get().tasks, id) }),
      setFilters: ({ sort, status, range, search }) => change({
        settings: { ...get().settings, sort, filterStatus: status, filterRange: range, search }
      }),
      setTheme: (theme) => {
        applyTheme(theme);
        change({ settings: { ...get().settings, theme } }, true);
      },
      setWeeklyGoal: (goal) => change({
        settings: { ...get().settings, weeklyGoal: clampWeeklyGoal(goal) }
      }, true),
      // Backup erstellen.
      exportBackup: () => buildBackup(pickAppState(get())),
      // Backup importieren.
      importBackup: (backup) => {
        if (!isRestorableBackup(backup)) {
          throw new Error('Invalid backup file.');
        }
        const data = restoreBackup(backup);
        if (data.applications.some((app) => !app.sentDate)) throw new Error('Fehlendes Bewerbungsdatum.');
        return replace(data);
      },
      resetAll: () => replace(null)
    };
  };
};

// Für Tests: Store-Factory mit eigenem Storage.
export const createAppStore = (driver?: StorageDriver) => createStore<AppStoreState>(createState(driver));

// Standard-Store für die App.
export const useAppStore = create<AppStoreState>(createState(storage));

// Nur die echten App-Daten (ohne Methoden) extrahieren.
const pickAppState = (state: AppStoreState): AppState => ({
  applications: state.applications,
  tasks: state.tasks,
  settings: state.settings
});
