import { useState } from 'react';
import { eventsApi } from '../../api/endpoints';
import type { EventDetail, ParticipantRow } from '../../api/types';
import { Alert, Badge, ConfirmDialog } from '../../components/ui';
import { useAction } from '../../lib/useAction';
import { WISH_LIMIT } from '@amigo/shared';

export function ParticipantsCard({ event, reload }: { event: EventDetail; reload: () => void }) {
  const [removing, setRemoving] = useState<ParticipantRow | null>(null);
  const [resetting, setResetting] = useState<ParticipantRow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const remove = useAction();
  const reset = useAction();
  const drawn = event.status !== 'open';

  return (
    <section className="card" aria-labelledby="participantes-h">
      <h2 id="participantes-h">Participantes ({event.participants.length})</h2>
      {notice && <Alert kind="success">{notice}</Alert>}
      {event.participants.length === 0 ? (
        <p>Ninguém se cadastrou ainda. Compartilhe o link do evento no grupo.</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Nome</th>
                <th scope="col">E-mail</th>
                <th scope="col">Ideias</th>
                <th scope="col">Situação</th>
                <th scope="col">Ações</th>
              </tr>
            </thead>
            <tbody>
              {event.participants.map((p) => (
                <tr key={p.id}>
                  <td data-label="Nome">
                    <strong>{p.name}</strong>
                  </td>
                  <td data-label="E-mail" style={{ overflowWrap: 'anywhere' }}>
                    {p.email}
                  </td>
                  <td data-label="Ideias">
                    {p.wishCount} de {WISH_LIMIT}
                  </td>
                  <td data-label="Situação">
                    <span className="cell-stack">
                      <Badge tone="ok">Cadastrado</Badge>
                      {p.isOrganizer && <Badge tone="gold">Organizador</Badge>}
                      {p.wishCount === 0 && <Badge tone="neutral">Sem ideias</Badge>}
                      {drawn && <Badge tone={p.viewedResult ? 'ok' : 'neutral'}>{p.viewedResult ? 'Viu o resultado' : 'Não viu o resultado'}</Badge>}
                      {p.locked && <Badge tone="bad">Bloqueado</Badge>}
                    </span>
                  </td>
                  <td data-label="Ações">
                    <span className="actions">
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setResetting(p)} aria-label={`Redefinir PIN de ${p.name}`}>
                        Redefinir PIN
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRemoving(p)} aria-label={`Remover ${p.name}`}>
                        Remover
                      </button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {removing && (
        <ConfirmDialog
          title={`Remover ${removing.name}?`}
          confirmLabel="Remover participante"
          danger
          busy={remove.busy}
          onCancel={() => {
            setRemoving(null);
            remove.setError(null);
          }}
          onConfirm={() =>
            void remove.run(async () => {
              await eventsApi.removeParticipant(event.id, removing.id);
              setRemoving(null);
              reload();
            })
          }
        >
          <p>
            {removing.name} e as ideias de presente cadastradas serão apagados.
            {drawn && ' Como o sorteio já foi feito, ele será invalidado e será preciso refazê-lo.'}
          </p>
          {remove.error && <Alert>{remove.error}</Alert>}
        </ConfirmDialog>
      )}

      {resetting && (
        <ConfirmDialog
          title={`Redefinir PIN de ${resetting.name}?`}
          confirmLabel="Enviar link por e-mail"
          busy={reset.busy}
          onCancel={() => {
            setResetting(null);
            reset.setError(null);
          }}
          onConfirm={() =>
            void reset.run(async () => {
              await eventsApi.resetPin(event.id, resetting.id);
              setNotice(`Enviamos um link de redefinição de PIN para ${resetting.email}. Você não vê o PIN nem o resultado dessa pessoa.`);
              setResetting(null);
            })
          }
        >
          <p>
            Enviaremos para <strong>{resetting.email}</strong> um link para criar um novo PIN. Isso também desbloqueia o acesso.
          </p>
          {reset.error && <Alert>{reset.error}</Alert>}
        </ConfirmDialog>
      )}
    </section>
  );
}
