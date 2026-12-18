import type {
  AppState,
  ApplicationStatus,
  FilterRange,
  FilterSettings,
  JobApplication,
  NewApplication,
  SortOption,
  Task,
  BackupFile,
  DashboardStats,
  ThemeMode
} from '../types';
import { isCalendarDate, originalCalendarDay, normalizeDateOnly, parseDateValue, stripTime, toDateOnly } from './date';

// Feste Reihenfolge für Status-Sortierung.
export const STATUS_ORDER: ApplicationStatus[] = [
  'Beworben',
  'Interview',
  'Angebot',
  'Abgelehnt',
  'Zurückgezogen'
];

const TERMINAL_STATUSES: ApplicationStatus[] = ['Abgelehnt', 'Zurückgezogen'];
const SORT_OPTIONS: SortOption[] = ['sentDate', 'status', 'followUp'];
const FILTER_RANGES: FilterRange[] = ['all', '7d', '14d', '30d', '90d', '180d', '365d'];
const THEME_MODES: ThemeMode[] = ['light', 'dark'];
const TASK_TYPES: Task['type'][] = ['task', 'interview', 'reminder'];

// Monatslabels für die Verlaufsgrafik.
const MONTH_LABELS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];

// Standard-Startzustand der App.
export const defaultState: AppState = {
  applications: [],
  tasks: [],
  settings: {
    theme: 'dark',
    sort: 'followUp',
    filterStatus: 'Alle',
    filterRange: 'all',
    search: '',
    weeklyGoal: 5
  }
};

// Neue Bewerbung erzeugen und Standardwerte setzen.
export const createApplication = (partial: NewApplication, now: Date = new Date()): JobApplication => {
  const timestamp = now.toISOString();
  if (!isCalendarDate(partial.sentDate)) throw new Error('Ungültiges Bewerbungsdatum.');
  return normalizeApplication({ ...partial, ...resolveFollowUp(undefined, partial, now) }, timestamp);
};

// Neue Aufgabe erzeugen und Standardwerte setzen.
export const createTask = (partial: Partial<Task> = {}, now: Date = new Date()): Task => {
  const timestamp = now.toISOString();
  return normalizeTask(partial, new Set(), timestamp);
};

// Bewerbung in die Liste einfügen (oben).
export const addApplication = (applications: JobApplication[], application: JobApplication): JobApplication[] => [
  application,
  ...applications
];

// Bewerbung aktualisieren.
export const updateApplication = (
  applications: JobApplication[],
  id: string,
  patch: Partial<JobApplication>,
  now: Date = new Date()
): JobApplication[] =>
  applications.map((application) => {
    if (application.id !== id) return application;

    if ('sentDate' in patch && !isCalendarDate(patch.sentDate)) throw new Error('Ungültiges Bewerbungsdatum.');
    const nextApplication = normalizeApplication({
      ...application,
      ...patch,
      ...resolveFollowUp(application, patch, now),
      createdAt: application.createdAt,
      updatedAt: now.toISOString()
    }, now.toISOString());

    if (application.status === nextApplication.status) return nextApplication;

    return {
      ...nextApplication,
      history: [
        ...(application.history ?? []),
        {
          status: nextApplication.status,
          date: now.toISOString()
        }
      ]
    };
  });

// Bewerbung löschen.
export const deleteApplication = (applications: JobApplication[], id: string): JobApplication[] =>
  applications.filter((application) => application.id !== id);

// Status ändern und optional Historie + Follow-up setzen.
export const changeStatus = (
  applications: JobApplication[],
  id: string,
  status: ApplicationStatus,
  now: Date = new Date()
): JobApplication[] =>
  updateApplication(applications, id, { status }, now);

// Automatisches Follow-up-Datum je Status berechnen.
export const calculateFollowUpDate = (status: ApplicationStatus, baseDate: Date = new Date()): string | null => {
  const dayOffsets: Record<ApplicationStatus, number | null> = {
    Beworben: 7,
    Interview: 3,
    Angebot: 2,
    Abgelehnt: null,
    Zurückgezogen: null
  };

  const offset = dayOffsets[status];
  if (!offset) return null;

  const target = new Date(baseDate);
  target.setDate(target.getDate() + offset);
  return toDateOnly(target);
};

// Gemeinsame Regel für Formular, Korrekturen und den direkten Statuswechsel auf der Karte.
export const resolveFollowUp = (
  initial: Partial<JobApplication> | undefined,
  patch: Partial<JobApplication>,
  now: Date
): Pick<JobApplication, 'followUpDate' | 'followUpMode'> => {
  const status = patch.status ?? initial?.status ?? 'Beworben';
  const sentDate = patch.sentDate ?? initial?.sentDate;
  if (isTerminalStatus(status)) return { followUpDate: undefined, followUpMode: undefined };

  if ('followUpDate' in patch && patch.followUpMode !== 'auto') {
    return { followUpDate: normalizeDateOnly(patch.followUpDate), followUpMode: 'manual' };
  }

  // Termine aus älteren Sicherungen ohne Kennzeichnung wie manuelle Eingaben schützen.
  const manual = initial?.followUpMode === 'manual' || (initial?.followUpDate && !initial.followUpMode);
  if (manual) return { followUpDate: initial?.followUpDate, followUpMode: 'manual' };
  if (initial && initial.status === status && (status !== 'Beworben' || initial.sentDate === sentDate)) {
    return { followUpDate: initial.followUpDate, followUpMode: initial.followUpMode ?? 'auto' };
  }

  const base = status === 'Beworben' ? parseDateValue(sentDate) : now;
  const suggestion = base && calculateFollowUpDate(status, base);
  return {
    followUpDate: suggestion && suggestion >= toDateOnly(now) ? suggestion : undefined,
    followUpMode: 'auto'
  };
};

// Aufgabe hinzufügen.
export const addTask = (tasks: Task[], task: Task): Task[] => [task, ...tasks];

// Aufgabe aktualisieren.
export const updateTask = (tasks: Task[], id: string, patch: Partial<Task>, now: Date = new Date()): Task[] =>
  tasks.map((task) => {
    if (task.id !== id) return task;

    const nextTask = {
      ...task,
      ...patch,
      updatedAt: now.toISOString()
    };

    if (patch.done === false) {
      return {
        ...nextTask,
        done: false,
        completionNote: undefined,
        completedAt: undefined
      };
    }

    if (patch.done === true) {
      return {
        ...nextTask,
        done: true,
        completedAt: nextTask.completedAt ?? now.toISOString()
      };
    }

    return nextTask;
  });

// Aufgabe löschen.
export const deleteTask = (tasks: Task[], id: string): Task[] => tasks.filter((task) => task.id !== id);

// Bewerbungen nach Status, Zeitraum und Suchbegriff filtern.
export const filterApplications = (
  applications: JobApplication[],
  filters: Pick<FilterSettings, 'status' | 'range' | 'search'>,
  now: Date = new Date()
): JobApplication[] => {
  const search = filters.search.trim().toLowerCase();
  const cutoff = filters.range === 'all' ? null : subtractDays(stripTime(now), rangeToDays(filters.range) - 1);

  return applications.filter((application) => {
    if (filters.status !== 'Alle' && application.status !== filters.status) return false;
    if (search) {
      const company = application.company?.toLowerCase() ?? '';
      const position = application.position?.toLowerCase() ?? '';
      if (!company.includes(search) && !position.includes(search)) return false;
    }
    if (cutoff) {
      const sent = parseDateValue(application.sentDate);
      if (!sent || sent < cutoff || sent > now) return false;
    }
    return true;
  });
};

// Bewerbungen sortieren nach Datum, Status oder Follow-up.
export const sortApplications = (applications: JobApplication[], sort: SortOption): JobApplication[] => {
  const sorted = [...applications];
  if (sort === 'status') {
    sorted.sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));
    return sorted;
  }
  if (sort === 'followUp') {
    sorted.sort((a, b) => {
      if (!a.followUpDate && !b.followUpDate) return 0;
      if (!a.followUpDate) return 1;
      if (!b.followUpDate) return -1;
      return getSortableTime(a.followUpDate) - getSortableTime(b.followUpDate);
    });
    return sorted;
  }
  sorted.sort((a, b) => b.sentDate.localeCompare(a.sentDate));
  return sorted;
};

// Dashboard-Statistiken berechnen.
export const getDashboardStats = (applications: JobApplication[], now: Date = new Date()): DashboardStats => {
  const byStatus = STATUS_ORDER.reduce((acc, status) => {
    acc[status] = 0;
    return acc;
  }, {} as Record<ApplicationStatus, number>);

  applications.forEach((application) => {
    if (!isApplicationStatus(application.status)) return;
    byStatus[application.status] += 1;
  });

  const startOfWeek = getStartOfWeek(now);
  const thisWeek = applications.filter((application) => {
    const sent = parseDateValue(application.sentDate);
    return Boolean(sent && sent >= startOfWeek && sent <= now);
  }).length;
  const lastSixMonths = Array.from({ length: 6 }).map((_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - (5 - index), 1);
    const label = MONTH_LABELS[date.getMonth()];
    const count = applications.filter((application) => {
      const sent = parseDateValue(application.sentDate);
      if (!sent || sent > now) return false;
      return sent.getMonth() === date.getMonth() && sent.getFullYear() === date.getFullYear();
    }).length;
    return { label, count };
  });

  const followUpsDue = applications
    .filter((application) => application.followUpDate && !isTerminalStatus(application.status))
    .filter((application) => {
      const followUpDate = parseDateValue(application.followUpDate);
      return Boolean(followUpDate && followUpDate <= stripTime(now));
    })
    .sort((a, b) => getSortableTime(a.followUpDate) - getSortableTime(b.followUpDate));

  return {
    total: applications.length,
    byStatus,
    thisWeek,
    thisMonth: lastSixMonths[lastSixMonths.length - 1].count,
    lastSixMonths,
    followUpsDue
  };
};

// Backup-Objekt bauen (inkl. Versionsfeld).
export const buildBackup = (state: AppState, now: Date = new Date()): BackupFile => ({
  version: '1.0',
  createdAt: now.toISOString(),
  data: state
});

type RawState = { applications: unknown[]; tasks: unknown[]; settings: unknown };
type RestorableBackup = { version: '1.0'; data: RawState } | RawState;

const isObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export const isRestorableBackup = (value: unknown): value is RestorableBackup => {
  if (!isObject(value)) return false;
  const wrapped = 'version' in value;
  if (wrapped && (value.version !== '1.0' || typeof value.createdAt !== 'string' || !parseDateValue(value.createdAt))) {
    return false;
  }

  const data = wrapped ? value.data : value;
  if (!isObject(data) || !isObject(data.settings)) return false;
  return Array.isArray(data.applications) && data.applications.every((app) =>
    isObject(app) && typeof app.id === 'string' && app.id.trim() && (app.status === 'Entwurf' || isApplicationStatus(app.status))
  ) && Array.isArray(data.tasks) && data.tasks.every((task) =>
    isObject(task) && typeof task.id === 'string' && task.id.trim() && typeof task.title === 'string'
  );
};

// Backup prüfen und auf gültigen Zustand zurückführen.
export const restoreBackup = (backup: unknown): AppState => {
  if (!isRestorableBackup(backup)) return cloneDefaultState();
  const payload = 'version' in backup ? backup.data : backup;
  const fallbackTimestamp = new Date().toISOString();
  const applications = normalizeApplications(payload.applications, fallbackTimestamp);
  const applicationIds = new Set(applications.map((application) => application.id));
  const tasks = normalizeTasks(payload.tasks, applicationIds, fallbackTimestamp);

  return {
    applications,
    tasks,
    settings: normalizeSettings(payload.settings)
  };
};

const cloneDefaultState = (): AppState => ({
  applications: [],
  tasks: [],
  settings: { ...defaultState.settings }
});

const normalizeApplications = (applications: unknown[], fallbackTimestamp: string): JobApplication[] => {
  const usedIds = new Set<string>();

  return applications.map((application) => {
    const normalized = normalizeApplication(application, fallbackTimestamp);
    if (!usedIds.has(normalized.id)) {
      usedIds.add(normalized.id);
      return normalized;
    }

    const id = generateId();
    usedIds.add(id);
    return { ...normalized, id };
  });
};

const normalizeTasks = (tasks: unknown[], applicationIds: Set<string>, fallbackTimestamp: string): Task[] => {
  const usedIds = new Set<string>();

  return tasks.map((task) => {
    const normalized = normalizeTask(task, applicationIds, fallbackTimestamp);
    if (!usedIds.has(normalized.id)) {
      usedIds.add(normalized.id);
      return normalized;
    }

    const id = generateId();
    usedIds.add(id);
    return { ...normalized, id };
  });
};

const normalizeApplication = (value: unknown, fallbackTimestamp: string): JobApplication => {
  const source = getRecord(value);
  const status = isApplicationStatus(source.status) ? source.status : 'Beworben';
  // Vor dem Zeitstempel-Fallback prüfen, sonst würde ein fehlender Versandtag zu heute.
  const sentDate = isCalendarDate(source.sentDate) ? source.sentDate : originalCalendarDay(source.createdAt) ?? '';
  const followUpDate = isTerminalStatus(status) ? undefined : normalizeDateOnlyValue(source.followUpDate);
  const history = normalizeHistory(source.history);
  const application: JobApplication = {
    id: normalizeId(source.id) ?? generateId(),
    status,
    sentDate,
    createdAt: sentDate ? normalizeTimestamp(source.createdAt, fallbackTimestamp) : '',
    updatedAt: normalizeTimestamp(source.updatedAt, fallbackTimestamp)
  };

  assignOptional(application, 'company', normalizeText(source.company));
  assignOptional(application, 'position', normalizeText(source.position));
  assignOptional(application, 'location', normalizeText(source.location));
  assignOptional(application, 'link', normalizeHttpUrl(source.link));
  assignOptional(application, 'source', normalizeText(source.source));
  assignOptional(application, 'followUpDate', followUpDate);
  if (!isTerminalStatus(status)) {
    if (source.followUpMode === 'auto') application.followUpMode = 'auto';
    else if (source.followUpMode === 'manual' || followUpDate) application.followUpMode = 'manual';
  }
  assignOptional(application, 'contact', normalizeText(source.contact));
  assignOptional(application, 'notes', normalizeText(source.notes));
  assignOptional(application, 'history', history.length > 0 ? history : undefined);

  return application;
};

const normalizeTask = (value: unknown, applicationIds: Set<string>, fallbackTimestamp: string): Task => {
  const source = getRecord(value);
  const done = source.done === true;
  const task: Task = {
    id: normalizeId(source.id) ?? generateId(),
    applicationId: normalizeApplicationId(source.applicationId, applicationIds),
    title: normalizeText(source.title) ?? '',
    done,
    type: isTaskType(source.type) ? source.type : 'task',
    createdAt: normalizeTimestamp(source.createdAt, fallbackTimestamp),
    updatedAt: normalizeTimestamp(source.updatedAt, fallbackTimestamp)
  };

  assignOptional(task, 'dueDate', normalizeDateOnlyValue(source.dueDate));

  if (done) {
    assignOptional(task, 'completionNote', normalizeText(source.completionNote));
    assignOptional(task, 'completedAt', normalizeTimestamp(source.completedAt, undefined));
  }

  return task;
};

const normalizeSettings = (value: unknown): AppState['settings'] => {
  const source = getRecord(value);

  return {
    theme: isThemeMode(source.theme) ? source.theme : defaultState.settings.theme,
    sort: source.sort === 'createdAt' ? 'sentDate' : isSortOption(source.sort) ? source.sort : defaultState.settings.sort,
    filterStatus:
      source.filterStatus === 'Alle' || isApplicationStatus(source.filterStatus)
        ? source.filterStatus
        : defaultState.settings.filterStatus,
    filterRange: isFilterRange(source.filterRange) ? source.filterRange : defaultState.settings.filterRange,
    search: normalizeText(source.search) ?? defaultState.settings.search,
    weeklyGoal: normalizeWeeklyGoal(source.weeklyGoal)
  };
};

const normalizeHistory = (value: unknown): NonNullable<JobApplication['history']> => {
  if (!Array.isArray(value)) return [];

  return value
    .map((item) => {
      const source = getRecord(item);
      const status = source.status === 'Entwurf' ? 'Beworben' : source.status;
      if (!isApplicationStatus(status)) return null;
      const date = normalizeTimestamp(source.date, undefined);
      if (!date) return null;
      return { status, date };
    })
    .filter((item): item is NonNullable<JobApplication['history']>[number] => Boolean(item));
};

const assignOptional = <T extends object, K extends keyof T>(target: T, key: K, value: T[K] | undefined): void => {
  if (value !== undefined) {
    target[key] = value;
  }
};

const getRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {};

const normalizeText = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim();
  return normalized ? normalized : undefined;
};

const normalizeId = (value: unknown): string | undefined => normalizeText(value);

const normalizeApplicationId = (value: unknown, applicationIds: Set<string>): string => {
  const applicationId = normalizeId(value);
  if (!applicationId || applicationId === 'unknown') return 'unknown';
  return applicationIds.size === 0 || applicationIds.has(applicationId) ? applicationId : 'unknown';
};

const normalizeDateOnlyValue = (value: unknown): string | undefined =>
  typeof value === 'string' ? normalizeDateOnly(value) : undefined;

function normalizeTimestamp(value: unknown, fallback: string): string;
function normalizeTimestamp(value: unknown, fallback?: undefined): string | undefined;
function normalizeTimestamp(value: unknown, fallback?: string): string | undefined {
  if (typeof value !== 'string') return fallback;
  const date = parseDateValue(value);
  return date ? date.toISOString() : fallback;
}

const normalizeHttpUrl = (value: unknown): string | undefined => {
  const text = normalizeText(value);
  if (!text) return undefined;
  const candidate = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(text) ? text : `https://${text}`;

  try {
    const url = new URL(candidate);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
};

const normalizeWeeklyGoal = (value: unknown): number => {
  const numeric = typeof value === 'number' ? value : Number(value);
  const rounded = Math.round(numeric);
  if (!Number.isFinite(rounded)) return defaultState.settings.weeklyGoal;
  return Math.min(30, Math.max(1, rounded));
};

const isApplicationStatus = (value: unknown): value is ApplicationStatus =>
  typeof value === 'string' && STATUS_ORDER.includes(value as ApplicationStatus);

const isSortOption = (value: unknown): value is SortOption =>
  typeof value === 'string' && SORT_OPTIONS.includes(value as SortOption);

const isFilterRange = (value: unknown): value is FilterRange =>
  typeof value === 'string' && FILTER_RANGES.includes(value as FilterRange);

const isThemeMode = (value: unknown): value is ThemeMode =>
  typeof value === 'string' && THEME_MODES.includes(value as ThemeMode);

const isTaskType = (value: unknown): value is Task['type'] =>
  typeof value === 'string' && TASK_TYPES.includes(value as Task['type']);

// ID erzeugen (crypto.randomUUID falls verfügbar).
const generateId = (): string => {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `id_${Math.random().toString(36).slice(2)}${Date.now()}`;
};

export const isTerminalStatus = (status: ApplicationStatus): boolean => TERMINAL_STATUSES.includes(status);

const getSortableTime = (value?: string): number => parseDateValue(value)?.getTime() ?? Number.MAX_SAFE_INTEGER;

// Zeitraum-Filter in Tage umrechnen.
const rangeToDays = (range: FilterRange): number => {
  switch (range) {
    case '7d':
      return 7;
    case '14d':
      return 14;
    case '30d':
      return 30;
    case '90d':
      return 90;
    case '180d':
      return 180;
    case '365d':
      return 365;
    default:
      return 0;
  }
};

// Datum um X Tage zurücksetzen.
const subtractDays = (date: Date, days: number): Date => {
  const target = new Date(date);
  target.setDate(target.getDate() - days);
  return target;
};

// Start der Woche (Montag) berechnen.
export const getStartOfWeek = (date: Date): Date => {
  const day = date.getDay();
  const diff = (day === 0 ? -6 : 1) - day;
  const start = new Date(date);
  start.setDate(date.getDate() + diff);
  start.setHours(0, 0, 0, 0);
  return start;
};
