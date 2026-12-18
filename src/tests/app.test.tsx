import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AppState, JobApplication } from '../types';
import { ToastProvider } from '../components/ui';

const mockUseAppStore = vi.fn();
const mockPrint = vi.fn();
const originalMatchMedia = window.matchMedia;
const originalShowSaveFilePicker = (window as Window & { showSaveFilePicker?: unknown }).showSaveFilePicker;
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;
const originalScrollIntoView = Element.prototype.scrollIntoView;

vi.mock('../store/appStore', () => ({
  useAppStore: () => mockUseAppStore()
}));

vi.mock('react-to-print', () => ({
  useReactToPrint: () => mockPrint
}));

import App from '../App';

const renderApp = () =>
  render(
    <ToastProvider>
      <App />
    </ToastProvider>
  );

const createApplication = (patch: Partial<JobApplication> = {}): JobApplication => ({
  id: 'app-1',
  status: 'Beworben',
  company: 'Acme',
  position: 'Engineer',
  sentDate: '2024-12-31',
  createdAt: '2025-01-10T10:00:00.000Z',
  updatedAt: '2025-01-10T10:00:00.000Z',
  ...patch
});

const createAppState = (): AppState => ({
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
});

const createStoreSlice = () => ({
  ...createAppState(),
  isHydrated: true,
  hydrate: vi.fn(async () => undefined),
  flushSave: vi.fn(async () => undefined),
  addApplication: vi.fn(),
  updateApplication: vi.fn(),
  deleteApplication: vi.fn(),
  changeStatus: vi.fn(),
  addTask: vi.fn(),
  updateTask: vi.fn(),
  deleteTask: vi.fn(),
  setFilters: vi.fn(),
  setTheme: vi.fn(),
  setWeeklyGoal: vi.fn(),
  exportBackup: vi.fn(() => ({
    version: '1.0' as const,
    createdAt: new Date('2025-01-01T00:00:00.000Z').toISOString(),
    data: createAppState()
  })),
  importBackup: vi.fn(),
  resetAll: vi.fn(async () => undefined)
});

describe('App', () => {
  beforeEach(() => {
    mockUseAppStore.mockReset();
    mockPrint.mockReset();
    Element.prototype.scrollIntoView = vi.fn();
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    (window as Window & { showSaveFilePicker?: unknown }).showSaveFilePicker = originalShowSaveFilePicker;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    Element.prototype.scrollIntoView = originalScrollIntoView;
    vi.restoreAllMocks();
  });

  it('renders skeleton while store is not hydrated', () => {
    const store = createStoreSlice();
    store.isHydrated = false;
    mockUseAppStore.mockReturnValue(store);

    const { container } = renderApp();
    expect(store.hydrate).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
    expect(screen.queryByText(/job tracker/i)).not.toBeInTheDocument();
  });

  it('toggles theme, triggers print and flushes save on pagehide', async () => {
    const user = userEvent.setup();
    const store = createStoreSlice();
    mockUseAppStore.mockReturnValue(store);

    renderApp();
    expect(store.hydrate).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /hellmodus/i }));
    expect(store.setTheme).toHaveBeenCalledWith('light');

    await user.click(screen.getByRole('button', { name: /pdf \/ drucken/i }));
    expect(mockPrint).toHaveBeenCalledTimes(1);

    fireEvent(window, new Event('pagehide'));
    expect(store.flushSave).toHaveBeenCalledTimes(1);
  });

  it('uses native printing in standalone mode', async () => {
    const user = userEvent.setup();
    const store = createStoreSlice();
    mockUseAppStore.mockReturnValue(store);

    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(display-mode: standalone)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    })) as unknown as typeof window.matchMedia;

    const nativePrintSpy = vi.spyOn(window, 'print').mockImplementation(() => undefined);

    renderApp();
    await user.click(screen.getByRole('button', { name: /pdf \/ drucken/i }));

    expect(nativePrintSpy).toHaveBeenCalledTimes(1);
    expect(mockPrint).not.toHaveBeenCalled();
  });

  it('marks the mobile action bar as print-hidden', () => {
    const store = createStoreSlice();
    mockUseAppStore.mockReturnValue(store);

    renderApp();

    expect(screen.getByRole('navigation', { name: /mobile hauptaktionen/i })).toHaveClass('print-hidden');
  });

  it('resets filters from empty filtered list view', async () => {
    const user = userEvent.setup();
    const store = createStoreSlice();
    store.applications = [createApplication()];
    store.settings.search = 'kein-treffer';
    store.settings.filterStatus = 'Beworben';
    mockUseAppStore.mockReturnValue(store);

    renderApp();

    expect(screen.getByText(/keine treffer für die aktuellen filter/i)).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: /filter zurücksetzen/i })[0]);

    expect(store.setFilters).toHaveBeenCalledWith({
      status: 'Alle',
      range: 'all',
      search: '',
      sort: 'followUp'
    });
  });

  it('sets the status filter from the dashboard overview', async () => {
    const user = userEvent.setup();
    const store = createStoreSlice();
    store.applications = [
      createApplication({ id: 'app-1', company: 'Alpha', status: 'Beworben' }),
      createApplication({ id: 'app-2', company: 'Beta', status: 'Abgelehnt' })
    ];
    mockUseAppStore.mockReturnValue(store);

    renderApp();

    await user.click(screen.getByRole('tab', { name: /bewerbungen mit status beworben anzeigen/i }));

    expect(store.setFilters).toHaveBeenCalledWith({
      status: 'Beworben',
      range: 'all',
      search: '',
      sort: 'followUp'
    });
  });

  it('opens only one sheet from More and unlocks scrolling on close', () => {
    mockUseAppStore.mockReturnValue(createStoreSlice());
    renderApp();
    for (const name of ['Filter', 'Neue Bewerbung']) {
      fireEvent.click(screen.getByRole('button', { name: 'Mehr öffnen' }));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }));
      const dialog = screen.getByRole('dialog');
      expect(dialog).toHaveAccessibleName(new RegExp(name));
      expect(dialog.parentElement).toHaveClass('print-hidden');
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(document.body.style.overflow).toBe('');
    }
  });

  it('requires confirmation and cancels pending deletes when restoring a backup', async () => {
    const store = createStoreSlice();
    store.applications = [createApplication()];
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockUseAppStore.mockReturnValue(store);
    const { container } = renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Details anzeigen' }));
    const remove = screen.getByRole('button', { name: 'Löschen' });
    fireEvent.click(remove);
    fireEvent.click(remove);
    expect(screen.getAllByText('Undo')).toHaveLength(1);
    const file = new File([JSON.stringify({ ...createAppState(), applications: store.applications })], 'backup.json');
    fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [file] } });
    expect(await screen.findByText('Backup importiert')).toBeInTheDocument();
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('1 Bewerbung'));
    expect(store.importBackup).toHaveBeenCalledOnce();
    expect(screen.queryByText('Undo')).not.toBeInTheDocument();
    expect(store.deleteApplication).not.toHaveBeenCalled();
  });

  it('stages missing dates separately, allows cancelling, then confirms counts before replacing', async () => {
    const store = createStoreSlice();
    store.applications = [createApplication()];
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    mockUseAppStore.mockReturnValue(store);
    const { container } = renderApp();
    const file = new File([JSON.stringify({
      settings: {},
      applications: [
        { id: 'one', status: 'Entwurf', contact: 'Frau Maier' },
        { id: 'two', status: 'Interview', createdAt: '2025-01-03' },
        { id: 'three', status: 'Beworben', createdAt: 'invalid' }
      ],
      tasks: [{ id: 't', title: 'Rückruf', applicationId: 'one' }]
    })], 'legacy.json');
    const upload = () => fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [file] } });
    upload();
    const first = within(await screen.findByRole('dialog'));
    expect(first.getAllByLabelText(/Bewerbung [13]/)).toHaveLength(2);
    expect(first.queryByText(/Bewerbung 2/)).toBeNull();
    fireEvent.click(first.getByText('Abbrechen'));
    expect(store.importBackup).not.toHaveBeenCalled();
    expect(store.applications[0].company).toBe('Acme');

    upload();
    const dialog = within(await screen.findByRole('dialog'));
    const next = dialog.getByText('Weiter zur Bestätigung');
    fireEvent.change(dialog.getByLabelText(/Frau Maier/), { target: { value: '2025-01-02' } });
    fireEvent.click(next);
    expect(dialog.getByRole('alert')).toHaveTextContent(/gültiges Datum/);
    expect(confirm).not.toHaveBeenCalled();
    expect(store.importBackup).not.toHaveBeenCalled();

    fireEvent.change(dialog.getByLabelText(/Bewerbung 3/), { target: { value: '2025-01-04' } });
    fireEvent.click(next);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('3 Bewerbungen und 1 Aufgabe'));
    expect(store.importBackup).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(next);
    expect(await screen.findByText('Backup importiert')).toBeInTheDocument();
    expect(store.importBackup).toHaveBeenCalledOnce();
    expect(store.importBackup.mock.calls[0][0].applications).toMatchObject([
      { id: 'one', status: 'Beworben', sentDate: '2025-01-02' },
      { id: 'two', sentDate: '2025-01-03' },
      { id: 'three', sentDate: '2025-01-04' }
    ]);
  });

  it('refreshes follow-ups at local midnight without editing any data', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 11, 20, 23, 59, 59));
      const store = createStoreSlice();
      store.applications = [createApplication({ followUpDate: '2026-12-21' })];
      mockUseAppStore.mockReturnValue(store);
      renderApp();
      const card = screen.getByText('Follow-ups heute').closest('.metric-card')!;
      expect(card).toHaveTextContent('0 offen');
      act(() => vi.advanceTimersByTime(1100));
      expect(card).toHaveTextContent('1 offen');
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the five application statuses without drafts in the chart', () => {
    const store = createStoreSlice();
    store.applications = [createApplication()];
    mockUseAppStore.mockReturnValue(store);
    renderApp();
    const insights = within(screen.getByRole('complementary', { name: 'Insights' }));
    expect(insights.queryByText('Entwurf')).not.toBeInTheDocument();
    expect(insights.getByText('Beworben')).toBeInTheDocument();
    expect(insights.getByText('Zurückgezogen')).toBeInTheDocument();
    expect(insights.getByRole('img', { name: 'Statusverteilung als Diagramm' }).style.background).toMatch(/0deg 360deg/);
  });

  it('uses the file picker for backup export when supported', async () => {
    const user = userEvent.setup();
    const store = createStoreSlice();
    mockUseAppStore.mockReturnValue(store);

    const write = vi.fn<(payload: string) => Promise<void>>(async (_payload) => undefined);
    const close = vi.fn(async () => undefined);
    const createWritable = vi.fn(async () => ({ write, close }));
    const showSaveFilePicker = vi.fn(async () => ({ createWritable }));
    (window as Window & { showSaveFilePicker?: unknown }).showSaveFilePicker = showSaveFilePicker;

    renderApp();
    await act(async () => {
      await user.click(screen.getByRole('button', { name: /sichern/i }));
      await Promise.resolve();
    });

    expect(showSaveFilePicker).toHaveBeenCalledTimes(1);
    expect(createWritable).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(1);
    const exportedJson = write.mock.calls[0][0] as string;
    expect(JSON.parse(exportedJson)).toEqual(store.exportBackup());
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('falls back to download and shows a notice when file picker is unsupported', async () => {
    const store = createStoreSlice();
    mockUseAppStore.mockReturnValue(store);

    (window as Window & { showSaveFilePicker?: unknown }).showSaveFilePicker = undefined;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    URL.createObjectURL = vi.fn(() => 'blob:backup-url');
    URL.revokeObjectURL = vi.fn();

    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /sichern/i }));

    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/backup heruntergeladen/i)).toBeInTheDocument();
  });

  it('silently aborts backup export when the picker dialog is cancelled', async () => {
    const user = userEvent.setup();
    const store = createStoreSlice();
    mockUseAppStore.mockReturnValue(store);

    const showSaveFilePicker = vi.fn(async () => {
      throw new DOMException('The user aborted a request.', 'AbortError');
    });
    (window as Window & { showSaveFilePicker?: unknown }).showSaveFilePicker = showSaveFilePicker;

    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
    const createObjectUrlSpy = vi.spyOn(URL, 'createObjectURL');

    renderApp();
    await user.click(screen.getByRole('button', { name: /sichern/i }));

    expect(showSaveFilePicker).toHaveBeenCalledTimes(1);
    expect(alertSpy).not.toHaveBeenCalled();
    expect(createObjectUrlSpy).not.toHaveBeenCalled();
  });
});
