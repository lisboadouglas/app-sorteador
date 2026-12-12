import { useState, type FormEvent } from 'react';
import { eventCreateSchema, isSignupDeadlineValid, maxSignupDeadline } from '@amigo/shared';
import type { EventInput } from '../api/endpoints';
import { Alert, Field } from '../components/ui';
import { formatDate, parseMoney } from '../lib/format';
import { validate, type FieldErrors } from '../lib/validate';

export interface EventFormValues {
  name: string;
  description: string;
  eventDate: string;
  giftValue: string;
  signupDeadline: string;
}

export const emptyEventValues: EventFormValues = { name: '', description: '', eventDate: '', giftValue: '', signupDeadline: '' };

function deadlineMessage(eventDate: string, deadline: string): string | undefined {
  if (!eventDate || !deadline) return undefined;
  if (isSignupDeadlineValid(eventDate, deadline)) return undefined;
  return `O prazo de cadastro deve ser até ${formatDate(maxSignupDeadline(eventDate))}, 5 dias antes do evento.`;
}

/** Today as YYYY-MM-DD in Brasília time (fixed UTC-3, no DST). */
export function todayBrasilia(now: Date = new Date()): string {
  return new Date(now.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
}

export function EventForm({
  initial = emptyEventValues,
  submitLabel,
  onSubmit,
  error,
  busy,
}: {
  initial?: EventFormValues;
  submitLabel: string;
  onSubmit: (input: EventInput) => void | Promise<void>;
  error?: string | null;
  busy?: boolean;
}) {
  const [v, setV] = useState<EventFormValues>(initial);
  const [deadlineTouched, setDeadlineTouched] = useState(Boolean(initial.signupDeadline));
  const [errors, setErrors] = useState<FieldErrors>({});

  const today = todayBrasilia();
  const dateChanged = v.eventDate !== initial.eventDate;
  const deadlineChanged = v.signupDeadline !== initial.signupDeadline;
  const pastDateError =
    /^\d{4}-\d{2}-\d{2}$/.test(v.eventDate) && dateChanged && v.eventDate < today ? 'A data do evento já passou. Escolha uma data futura.' : undefined;
  const pastDeadlineError =
    /^\d{4}-\d{2}-\d{2}$/.test(v.signupDeadline) && deadlineChanged && v.signupDeadline < today
      ? 'O prazo de cadastro não pode ser anterior a hoje.'
      : undefined;
  const liveDeadlineError = pastDeadlineError ?? deadlineMessage(v.eventDate, v.signupDeadline);
  const blocked = Boolean(liveDeadlineError || pastDateError);

  function setDate(eventDate: string) {
    setV((p) => {
      const next = { ...p, eventDate };
      if (!deadlineTouched && /^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
        try {
          next.signupDeadline = maxSignupDeadline(eventDate);
        } catch {
          /* data incompleta */
        }
      }
      return next;
    });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (blocked) return;
    const gift = parseMoney(v.giftValue);
    const found: FieldErrors = {};
    if (Number.isNaN(gift)) found.giftValue = 'Informe um valor válido, por exemplo 50 ou 49,90.';
    const parsed = validate(
      eventCreateSchema,
      {
        name: v.name,
        description: v.description.trim() || null,
        eventDate: v.eventDate,
        giftValue: gift === null || Number.isNaN(gift) ? null : gift,
        signupDeadline: v.signupDeadline,
      },
      {
        name: 'Informe o nome do evento (até 100 caracteres).',
        description: 'A descrição pode ter até 1000 caracteres.',
        eventDate: 'Escolha a data do evento.',
        signupDeadline: deadlineMessage(v.eventDate, v.signupDeadline) ?? 'Escolha o prazo de cadastro.',
      },
    );
    if (!parsed.ok) Object.assign(found, parsed.errors);
    setErrors(found);
    if (!parsed.ok || Object.keys(found).length) return;
    await onSubmit(parsed.data as EventInput);
  }

  const maxDeadline = /^\d{4}-\d{2}-\d{2}$/.test(v.eventDate) ? maxSignupDeadline(v.eventDate) : undefined;

  return (
    <form onSubmit={(e) => void submit(e)} noValidate>
      {error && <Alert>{error}</Alert>}
      <Field label="Nome do evento" error={errors.name}>
        {(p) => <input {...p} className="input" maxLength={100} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />}
      </Field>
      <Field label="Descrição (opcional)" error={errors.description} hint="Regras, local, tema, o que for útil para o grupo.">
        {(p) => <textarea {...p} className="input" maxLength={1000} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />}
      </Field>
      <div className="form-grid cols-2">
        <Field label="Data do evento" error={pastDateError ?? errors.eventDate}>
          {(p) => <input {...p} className="input" type="date" value={v.eventDate} onChange={(e) => setDate(e.target.value)} />}
        </Field>
        <Field label="Valor sugerido do presente (R$)" error={errors.giftValue} hint="Deixe vazio para valor livre.">
          {(p) => <input {...p} className="input" inputMode="decimal" placeholder="50,00" value={v.giftValue} onChange={(e) => setV({ ...v, giftValue: e.target.value })} />}
        </Field>
      </div>
      <Field
        label="Prazo para cadastro"
        error={liveDeadlineError ?? errors.signupDeadline}
        hint={`${
          maxDeadline ? `Até ${formatDate(maxDeadline)} (5 dias antes do evento).` : 'Precisa ser pelo menos 5 dias antes do evento.'
        } O cadastro fecha às 23h59 (horário de Brasília) do dia limite.`}
      >
        {(p) => (
          <input
            {...p}
            className="input"
            type="date"
            value={v.signupDeadline}
            {...(maxDeadline ? { max: maxDeadline } : {})}
            onChange={(e) => {
              setDeadlineTouched(true);
              setV({ ...v, signupDeadline: e.target.value });
            }}
          />
        )}
      </Field>
      <button className="btn btn-primary" type="submit" disabled={busy || blocked}>
        {busy ? 'Salvando…' : submitLabel}
      </button>
    </form>
  );
}

