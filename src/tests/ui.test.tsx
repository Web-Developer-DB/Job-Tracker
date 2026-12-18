import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApplicationForm } from '../components/ApplicationForm';
import { ApplicationList } from '../components/ApplicationList';
import { Dashboard } from '../components/Dashboard';
import { FiltersBar } from '../components/FiltersBar';
import type { DashboardStats, FilterSettings } from '../types';

const baseFilters: FilterSettings = {
  status: 'Alle',
  range: 'all',
  search: '',
  sort: 'followUp'
};

describe('ApplicationForm', () => {
  it('submits entered values', () => {
    const handleSubmit = vi.fn();

    render(<ApplicationForm onSubmit={handleSubmit} />);

    fireEvent.change(screen.getByLabelText(/unternehmen/i), { target: { value: 'Nova' } });
    fireEvent.change(screen.getByLabelText(/abgeschickt am/i), { target: { value: '2025-01-31' } });
    fireEvent.click(screen.getByRole('button', { name: /speichern/i }));

    expect(handleSubmit).toHaveBeenCalled();
    expect(handleSubmit.mock.calls[0][0].company).toBe('Nova');
  });

  it('suggests a follow-up date when switching status to Beworben', () => {
    render(<ApplicationForm onSubmit={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/abgeschickt am/i), { target: { value: '2090-02-28' } });
    fireEvent.change(screen.getByLabelText(/^status$/i), { target: { value: 'Beworben' } });
    const followUpInput = screen.getByLabelText(/follow-up-datum/i) as HTMLInputElement;
    expect(followUpInput.value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('offers a follow-up when reopening an application but respects a manual date', () => {
    render(<ApplicationForm initial={{ status: 'Abgelehnt', sentDate: '2090-02-28' }} onSubmit={vi.fn()} />);
    const status = screen.getByLabelText(/^status$/i);
    const date = screen.getByLabelText(/follow-up-datum/i);
    fireEvent.change(status, { target: { value: 'Beworben' } });
    expect(date).not.toHaveValue('');
    fireEvent.change(date, { target: { value: '2030-05-01' } });
    fireEvent.change(status, { target: { value: 'Interview' } });
    expect(date).toHaveValue('2030-05-01');
  });

  it('clears and disables follow-up for terminal statuses', () => {
    render(<ApplicationForm onSubmit={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/abgeschickt am/i), { target: { value: '2090-02-28' } });
    fireEvent.change(screen.getByLabelText(/^status$/i), { target: { value: 'Beworben' } });
    fireEvent.change(screen.getByLabelText(/^status$/i), { target: { value: 'Abgelehnt' } });

    const followUpInput = screen.getByLabelText(/follow-up-datum/i) as HTMLInputElement;
    expect(followUpInput.value).toBe('');
    expect(followUpInput).toBeDisabled();
  });
});

describe('Dashboard', () => {
  it('shows KPI totals', () => {
    const stats: DashboardStats = {
      total: 3,
      byStatus: {
        Beworben: 2,
        Interview: 1,
        Angebot: 0,
        Abgelehnt: 0,
        Zurückgezogen: 0
      },
      thisWeek: 1,
      thisMonth: 2,
      lastSixMonths: [
        { label: 'Aug', count: 0 },
        { label: 'Sep', count: 0 },
        { label: 'Okt', count: 1 },
        { label: 'Nov', count: 0 },
        { label: 'Dez', count: 1 },
        { label: 'Jan', count: 1 }
      ],
      followUpsDue: []
    };

    render(
      <Dashboard
        stats={stats}
        weeklyGoal={5}
        onWeeklyGoalChange={vi.fn()}
        activeStatus="Alle"
        onStatusSelect={vi.fn()}
      />
    );

    const totalLabel = screen.getByText(/^gesamt$/i);
    const totalCard = totalLabel.closest('.metric-card');
    expect(totalCard).not.toBeNull();
    expect(within(totalCard as HTMLElement).getByText('3')).toBeInTheDocument();
  });
});

describe('FiltersBar', () => {
  it('fires onChange when selecting sort', async () => {
    const user = userEvent.setup();
    const handleChange = vi.fn();

    render(<FiltersBar value={baseFilters} onChange={handleChange} />);

    await user.selectOptions(screen.getByLabelText(/sortieren/i), 'status');
    expect(handleChange).toHaveBeenCalled();
  });
});

describe('ApplicationList', () => {
  it('shows filter empty state and allows reset', async () => {
    const user = userEvent.setup();
    const handleClear = vi.fn();

    render(
      <ApplicationList
        applications={[]}
        taskCounts={{}}
        tasksByApplication={{}}
        onUpdate={vi.fn()}
        onDelete={vi.fn()}
        onStatusChange={vi.fn()}
        onTaskUpdate={vi.fn()}
        onTaskDelete={vi.fn()}
        totalCount={3}
        hasActiveFilters
        onClearFilters={handleClear}
      />
    );

    expect(screen.getByText(/keine treffer für die aktuellen filter/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /filter zurücksetzen/i }));
    expect(handleClear).toHaveBeenCalledTimes(1);
  });

  it('shows initial empty state when no applications exist', () => {
    render(
      <ApplicationList
        applications={[]}
        taskCounts={{}}
        tasksByApplication={{}}
        onUpdate={vi.fn()}
        onDelete={vi.fn()}
        onStatusChange={vi.fn()}
        onTaskUpdate={vi.fn()}
        onTaskDelete={vi.fn()}
        totalCount={0}
      />
    );

    expect(screen.getByText(/noch keine bewerbungen/i)).toBeInTheDocument();
  });
});

describe('manual sent date', () => {
  it('requires only a valid date, starts blank and resets the suggestion', () => {
    const save = vi.fn();
    render(<ApplicationForm onSubmit={save} resetAfterSubmit />);
    const date = screen.getByLabelText(/abgeschickt am/i);
    const submit = screen.getByRole('button', { name: 'Speichern' });
    expect(date).toBeRequired();
    expect(date).toHaveValue('');
    expect(screen.getByLabelText('Status')).toHaveValue('Beworben');
    expect(screen.queryByRole('option', { name: 'Entwurf' })).toBeNull();
    fireEvent.click(submit);
    expect(screen.getByRole('alert')).toHaveTextContent(/gültiges Bewerbungsdatum/);
    expect(save).not.toHaveBeenCalled();
    fireEvent.change(date, { target: { value: '2024-02-29' } });
    fireEvent.click(submit);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ sentDate: '2024-02-29', status: 'Beworben' }));
    expect(date).toHaveValue('');
    expect(screen.getByLabelText('Follow-up-Datum')).toHaveValue('');
  });

  it('updates only automatic suggestions and respects a cleared date in the editor', () => {
    const save = vi.fn();
    render(<ApplicationForm onSubmit={save} initial={{
      sentDate: '2025-01-01', status: 'Beworben', followUpDate: '2025-01-08', followUpMode: 'auto'
    }} />);
    const sent = screen.getByLabelText(/abgeschickt am/i);
    const follow = screen.getByLabelText('Follow-up-Datum');
    expect(follow).toHaveValue('2025-01-08');
    fireEvent.change(sent, { target: { value: '2090-02-28' } });
    expect(follow).toHaveValue('2090-03-07');
    fireEvent.change(follow, { target: { value: '' } });
    fireEvent.change(sent, { target: { value: '2090-03-01' } });
    expect(follow).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ followUpMode: 'manual', followUpDate: undefined }));
  });
});

it('requires a sent date even when the process step was skipped', () => {
  const save = vi.fn();
  render(<ApplicationForm onSubmit={save} />);
  fireEvent.click(screen.getByText('Schrittmodus'));
  fireEvent.click(screen.getByText('3. Details'));
  fireEvent.click(screen.getByText('Speichern'));
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent(/gültiges Bewerbungsdatum/);
  fireEvent.change(screen.getByLabelText(/abgeschickt am/i), { target: { value: '2025-01-31' } });
  fireEvent.click(screen.getByText('Weiter'));
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Speichern'));
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ sentDate: '2025-01-31' }));
});
