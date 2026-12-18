import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { isCalendarDate } from '../services/date';
import { isTerminalStatus, resolveFollowUp, STATUS_ORDER } from '../services/logic';
import type { ApplicationStatus, JobApplication } from '../types';
import { useToday } from '../useToday';
import { Button, Input, Select, Textarea } from './ui';

const FORM_STEPS = ['Basis', 'Prozess', 'Details'];

export type ApplicationFormValues = Omit<JobApplication, 'id' | 'createdAt' | 'updatedAt' | 'history'>;

interface ApplicationFormProps {
  initial?: Partial<JobApplication>;
  onSubmit: (values: ApplicationFormValues) => void;
  onCancel?: () => void;
  embedded?: boolean;
  submitLabel?: string;
  resetAfterSubmit?: boolean;
}

const normalize = (value: string) => value.trim() || undefined;
const isLikelyUrl = (value: string): boolean => {
  if (!value.trim()) return true;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const fieldsFor = (initial?: Partial<JobApplication>) => ({
  company: initial?.company ?? '',
  position: initial?.position ?? '',
  location: initial?.location ?? '',
  source: initial?.source ?? '',
  link: initial?.link ?? '',
  contact: initial?.contact ?? '',
  notes: initial?.notes ?? '',
  status: initial?.status ?? 'Beworben',
  sentDate: initial?.sentDate ?? ''
});

export const ApplicationForm = ({
  initial,
  onSubmit,
  onCancel,
  embedded = false,
  submitLabel = 'Speichern',
  resetAfterSubmit = false
}: ApplicationFormProps) => {
  const [fields, setFields] = useState(() => fieldsFor(initial));
  // undefined bedeutet unverändert, ein leerer String bedeutet bewusst entfernt.
  const [manualDate, setManualDate] = useState<string>();
  const [step, setStep] = useState<number | null>(null);
  const [showSuccess, setShowSuccess] = useState(false);
  const [validate, setValidate] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const id = useId();
  const today = useToday();

  useEffect(() => {
    setFields(fieldsFor(initial));
    setManualDate(undefined);
    setValidate(false);
    setStep(null);
    setShowSuccess(false);
  }, [initial]);

  useEffect(() => {
    if (!showSuccess) return;
    const timeout = window.setTimeout(() => setShowSuccess(false), 3200);
    return () => window.clearTimeout(timeout);
  }, [showSuccess]);

  const { status, sentDate } = fields;
  const blocked = isTerminalStatus(status);
  const followUp = resolveFollowUp(initial, {
    status,
    sentDate,
    ...(manualDate !== undefined && { followUpDate: manualDate })
  }, today);
  const dateInvalid = !isCalendarDate(sentDate);
  const linkInvalid = !isLikelyUrl(fields.link);
  const input = (key: keyof Omit<typeof fields, 'status'>) => ({
    name: key,
    value: fields[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setFields({ ...fields, [key]: event.target.value })
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setValidate(true);
    if (dateInvalid || linkInvalid) {
      if (step !== null) setStep(linkInvalid ? 2 : 1);
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    if (!event.currentTarget.reportValidity()) return;

    onSubmit({
      company: normalize(fields.company),
      position: normalize(fields.position),
      location: normalize(fields.location),
      link: normalize(fields.link),
      source: normalize(fields.source),
      contact: normalize(fields.contact),
      notes: normalize(fields.notes),
      status,
      sentDate,
      ...followUp
    });
    if (!embedded) setShowSuccess(true);
    if (resetAfterSubmit && !initial) {
      setFields(fieldsFor());
      setManualDate(undefined);
      if (step !== null) setStep(0);
    }
    setValidate(false);
  };

  return (
    <form ref={formRef} noValidate onSubmit={handleSubmit} className={embedded ? '@container space-y-4' : '@container card space-y-4 p-6'}>
      {(!embedded || initial) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-xl">{initial ? 'Bewerbung bearbeiten' : 'Neue Bewerbung'}</h2>
          {!initial && (
            <Button onClick={() => setStep(step === null ? 0 : null)} variant="ghost">
              {step === null ? 'Schrittmodus' : 'Komplette Ansicht'}
            </Button>
          )}
        </div>
      )}
      {showSuccess && <p role="status">Bewerbung gespeichert.</p>}
      {step !== null && (
        <div className="flex flex-wrap gap-2">
          {FORM_STEPS.map((title, index) => (
            <Button key={title} aria-current={index === step ? 'step' : undefined}
              variant={index === step ? 'primary' : 'secondary'} onClick={() => setStep(index)}>
              {index + 1}. {title}
            </Button>
          ))}
        </div>
      )}

      <div className="application-fields grid grid-cols-1 gap-4 @[34rem]:grid-cols-2">
        {(step === null || step === 0) && (
          <>
            <label className="field-label">
              Unternehmen
              <Input {...input('company')} autoComplete="organization" placeholder="z. B. Nordlicht GmbH" />
            </label>
            <label className="field-label">
              Position
              <Input {...input('position')} autoComplete="organization-title" placeholder="z. B. Frontend Engineer" />
            </label>
            <label className="field-label">
              Ort / remote
              <Input {...input('location')} autoComplete="address-level2" placeholder="Berlin oder remote" />
            </label>
            <label className="field-label">
              Quelle
              <Input {...input('source')} placeholder="LinkedIn, Empfehlung, Karriereportal" />
            </label>
          </>
        )}

        {(step === null || step === 2) && (
          <label className="field-label col-span-full">
            Link zur Stellenanzeige
            <Input {...input('link')} type="url" inputMode="url" autoCapitalize="none" autoCorrect="off"
              autoComplete="url" placeholder="https://…" invalid={validate && linkInvalid}
              aria-invalid={validate && linkInvalid} aria-describedby={validate && linkInvalid ? id + '-link' : undefined} />
            {validate && linkInvalid && (
              <span id={id + '-link'} className="text-xs text-danger" role="alert">
                Bitte gib eine gültige Adresse mit https:// oder http:// ein.
              </span>
            )}
          </label>
        )}

        {(step === null || step === 1) && (
          <>
            <label className="field-label">
              Status
              <Select name="status" value={status}
                onChange={(event) => setFields({ ...fields, status: event.target.value as ApplicationStatus })}>
                {STATUS_ORDER.map((item) => <option key={item}>{item}</option>)}
              </Select>
            </label>
            <label className="field-label">
              Kontaktperson
              <Input {...input('contact')} autoComplete="name" placeholder="Name, E-Mail oder Telefon" />
            </label>
            <label className="field-label sent-date">
              <span>Bewerbung abgeschickt am <span className="field-note">(Pflichtfeld)</span></span>
              <Input {...input('sentDate')} type="date" required invalid={validate && dateInvalid}
                aria-invalid={validate && dateInvalid} aria-describedby={validate && dateInvalid ? id + '-date' : undefined} />
              {validate && dateInvalid && (
                <span id={id + '-date'} className="text-xs text-danger" role="alert">
                  Bitte gib ein gültiges Bewerbungsdatum ein.
                </span>
              )}
            </label>
            <label className="field-label">
              Follow-up-Datum
              <Input name="followUpDate" type="date" disabled={blocked}
                value={followUp.followUpDate ?? ''} onChange={(event) => setManualDate(event.target.value)} />
            </label>
          </>
        )}

        {(step === null || step === 2) && (
          <label className="field-label col-span-full">
            Notizen
            <Textarea {...input('notes')} rows={3} placeholder="Wichtige Infos, nächste Schritte, Feedback nach dem Gespräch …" />
          </label>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {step !== null && step > 0 && <Button onClick={() => setStep(step - 1)}>Zurück</Button>}
        {step !== null && step < FORM_STEPS.length - 1
          ? <Button onClick={() => setStep(step + 1)}>Weiter</Button>
          : <Button type="submit" variant="primary">{submitLabel}</Button>}
        {onCancel && <Button onClick={onCancel}>Abbrechen</Button>}
      </div>
    </form>
  );
};
