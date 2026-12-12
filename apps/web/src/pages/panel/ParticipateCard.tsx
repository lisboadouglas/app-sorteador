import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { participantRegisterSchema } from '@amigo/shared';
import { eventsApi } from '../../api/endpoints';
import type { EventDetail } from '../../api/types';
import { Alert, Field, PinField } from '../../components/ui';
import { MSG, validate, type FieldErrors } from '../../lib/validate';
import { useAction } from '../../lib/useAction';

export function ParticipateCard({ event, reload }: { event: EventDetail; reload: () => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [pin, setPin] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const action = useAction();
  const navigate = useNavigate();
  const already = event.participants.some((p) => p.isOrganizer);
  if (already) {
    return (
      <section className="card" aria-labelledby="parte-h">
        <h2 id="parte-h">Você está participando</h2>
        <p>
          Para ver sua lista e, depois do sorteio, seu amigo oculto,{' '}
          <Link to={`/e/${encodeURIComponent(event.publicToken)}/minha-lista`}>abra sua lista</Link>. Se pedir acesso, entre pelo link do evento com seu nome e PIN.
        </p>
      </section>
    );
  }
  if (event.status !== 'open') return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const v = validate(participantRegisterSchema, { name, email, pin }, { name: MSG.name, email: MSG.email, pin: MSG.pin });
    if (!v.ok) return setErrors(v.errors);
    setErrors({});
    const ok = await action.run(async () => {
      await eventsApi.participate(event.id, v.data);
      return true;
    });
    if (ok) navigate(`/e/${encodeURIComponent(event.publicToken)}/minha-lista`);
  }

  return (
    <section className="card" aria-labelledby="parte-h">
      <h2 id="parte-h">Participar do meu evento</h2>
      <p className="muted">Você também pode dar e ganhar presente. Use um nome e PIN próprios; ninguém, nem você, vê o resultado dos outros.</p>
      <form onSubmit={(e) => void submit(e)} noValidate>
        {action.error && <Alert>{action.error}</Alert>}
        <div className="form-grid cols-2">
          <Field label="Seu nome no evento" error={errors.name}>
            {(p) => <input {...p} className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />}
          </Field>
          <Field label="Seu e-mail" error={errors.email}>
            {(p) => <input {...p} className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
          </Field>
        </div>
        <PinField value={pin} onChange={setPin} error={errors.pin} />
        <button className="btn btn-secondary" disabled={action.busy}>
          {action.busy ? 'Salvando…' : 'Entrar no evento'}
        </button>
      </form>
    </section>
  );
}
