import { useState, type FormEvent } from 'react';
import { exclusionPairSchema } from '@amigo/shared';
import { eventsApi } from '../../api/endpoints';
import type { EventDetail } from '../../api/types';
import { Alert, Field } from '../../components/ui';
import { useAction } from '../../lib/useAction';

export function ExclusionsCard({ event, reload }: { event: EventDetail; reload: () => void }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>();
  const action = useAction();
  const name = (id: number) => event.participants.find((p) => p.id === id)?.name ?? 'Participante removido';
  const locked = event.status === 'drawn';

  async function add(e: FormEvent) {
    e.preventDefault();
    const r = exclusionPairSchema.safeParse({ aId: Number(a), bId: Number(b) });
    if (!r.success) {
      setFieldError(a && b && a === b ? 'Escolha duas pessoas diferentes.' : 'Escolha as duas pessoas.');
      return;
    }
    setFieldError(undefined);
    const ok = await action.run(async () => {
      await eventsApi.addExclusion(event.id, r.data);
      return true;
    });
    if (ok) {
      setA('');
      setB('');
      reload();
    }
  }

  return (
    <section className="card" aria-labelledby="restricoes-h">
      <h2 id="restricoes-h">Quem não pode se tirar</h2>
      <p className="muted">Útil para casais ou colegas que já se presenteiam. A restrição vale nos dois sentidos.</p>
      <p className="muted" id="regra-restricoes">
        Regra: restrições exigem pelo menos 4 participantes, e cada pessoa precisa ter ao menos 2 possíveis amigos para tirar. Isso evita que o resultado de alguém possa ser deduzido.
      </p>
      {action.error && <Alert>{action.error}</Alert>}
      {event.exclusions.length === 0 ? (
        <p>Nenhuma restrição definida.</p>
      ) : (
        <ul className="xlist">
          {event.exclusions.map((x) => (
            <li key={x.id}>
              <span>
                {name(x.aId)} <span aria-hidden="true">↔</span>
                <span className="sr-only"> e </span> {name(x.bId)}
              </span>
              {!locked && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  aria-label={`Remover restrição entre ${name(x.aId)} e ${name(x.bId)}`}
                  disabled={action.busy}
                  onClick={() =>
                    void action.run(async () => {
                      await eventsApi.removeExclusion(event.id, x.id);
                      reload();
                    })
                  }
                >
                  Remover
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {locked ? (
        <p className="muted">Para alterar restrições, refaça o sorteio quando necessário.</p>
      ) : event.participants.length < 4 ? (
        <Alert kind="info">Para criar restrições são necessários pelo menos 4 participantes (hoje há {event.participants.length}).</Alert>
      ) : (
        <form className="inline-form" onSubmit={(e) => void add(e)} noValidate>
          <Field label="Primeira pessoa" error={fieldError}>
            {(p) => (
              <select {...p} className="input" value={a} onChange={(e) => setA(e.target.value)}>
                <option value="">Escolha…</option>
                {event.participants.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Segunda pessoa">
            {(p) => (
              <select {...p} className="input" value={b} onChange={(e) => setB(e.target.value)}>
                <option value="">Escolha…</option>
                {event.participants.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <button className="btn btn-secondary" type="submit" disabled={action.busy}>
            Adicionar restrição
          </button>
        </form>
      )}
    </section>
  );
}
