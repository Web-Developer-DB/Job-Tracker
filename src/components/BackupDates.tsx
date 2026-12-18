import { useState, type FormEvent } from 'react';
import { isCalendarDate } from '../services/date';
import type { AppState } from '../types';
import { BottomSheet, Button, Input } from './ui';

interface BackupDatesProps {
  data: AppState;
  onCancel: () => void;
  onComplete: (data: AppState) => void;
}

export const BackupDates = ({ data, onCancel, onComplete }: BackupDatesProps) => {
  const [invalid, setInvalid] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const applications = data.applications.map((app, index) =>
      app.sentDate ? app : { ...app, sentDate: String(values.get(String(index)) ?? '') }
    );
    const missing = applications.findIndex((app) => !isCalendarDate(app.sentDate));
    if (missing !== -1) {
      setInvalid(true);
      form.querySelector<HTMLInputElement>(`[name="${missing}"]`)?.focus();
      return;
    }
    onComplete({ ...data, applications });
  };

  return (
    <BottomSheet open title="Bewerbungsdaten nachtragen" onClose={onCancel}>
      <form className="space-y-4" onSubmit={submit} onChange={() => setInvalid(false)} noValidate>
        <p className="text-sm text-muted">
          Für diese Bewerbungen fehlt ein gültiges Datum. Trage jeweils den Versandtag ein.
          Erst nach deiner Bestätigung werden die bisherigen Daten ersetzt.
        </p>
        {data.applications.map((app, index) => {
          if (app.sentDate) return null;
          const details = [app.company, app.position, app.location, app.source, app.contact, app.link, app.notes]
            .filter(Boolean).join(' · ');
          return (
            <label key={app.id} className="field-label">
              <span>Bewerbung {index + 1} · {app.status}</span>
              <span className="field-note [overflow-wrap:anywhere]">{details || app.id}</span>
              <Input type="date" name={String(index)} required />
            </label>
          );
        })}
        {invalid && <p role="alert" className="text-sm text-danger">Bitte gib für jede Bewerbung ein gültiges Datum ein.</p>}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" variant="primary">Weiter zur Bestätigung</Button>
          <Button onClick={onCancel}>Abbrechen</Button>
        </div>
      </form>
    </BottomSheet>
  );
};
