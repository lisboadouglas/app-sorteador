import { useState } from 'react';
import { MIN_PARTICIPANTS } from '@amigo/shared';
import { eventsApi } from '../../api/endpoints';
import type { EventDetail } from '../../api/types';
import { Alert, ConfirmDialog } from '../../components/ui';
import { formatDateTime } from '../../lib/format';
import { useAction } from '../../lib/useAction';

export function DrawCard({ event, reload }: { event: EventDetail; reload: () => void }) {
  const [confirm, setConfirm] = useState<'draw' | 'redraw' | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const action = useAction();
  const resend = useAction();
  const [resendOpen, setResendOpen] = useState(false);
  const enough = event.participants.length >= MIN_PARTICIPANTS;
  const redo = event.status !== 'open';

  function close() {
    setConfirm(null);
    action.setError(null);
  }

  return (
    <section className="card" aria-labelledby="sorteio-h">
      <h2 id="sorteio-h">Sorteio</h2>
      {done && <Alert kind="success">{done}</Alert>}
      {event.status === 'open' && (
        <>
          <p>
            Quando todos estiverem cadastrados, faça o sorteio. Os cadastros são encerrados e cada participante recebe um e-mail avisando.
          </p>
          {!enough && (
            <Alert kind="info">
              Faltam participantes: são necessários pelo menos {MIN_PARTICIPANTS} (hoje há {event.participants.length}).
            </Alert>
          )}
          <button type="button" className="btn btn-primary" disabled={!enough} onClick={() => setConfirm('draw')}>
            Realizar sorteio
          </button>
        </>
      )}
      {event.status === 'drawn' && (
        <>
          <Alert kind="success">Sorteio realizado{event.drawnAt ? ` em ${formatDateTime(event.drawnAt)}` : ''}. Os resultados estão travados.</Alert>
          <p className="muted">Se alguém desistir, remova a pessoa e refaça o sorteio. Todos serão avisados por e-mail.</p>
          <div className="btn-row">
            <button type="button" className="btn btn-ghost" onClick={() => setConfirm('redraw')}>
              Refazer sorteio
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setResendOpen(true)}>
              Reenviar e-mails do sorteio
            </button>
          </div>
        </>
      )}
      {event.status === 'needs_redraw' && (
        <>
          <Alert kind="warn">O sorteio anterior foi invalidado porque um participante saiu. Refaça o sorteio para que todos recebam novos amigos.</Alert>
          <button type="button" className="btn btn-primary" disabled={!enough} onClick={() => setConfirm('redraw')}>
            Refazer sorteio
          </button>
          {!enough && <p className="muted" style={{ marginTop: '0.75rem' }}>É preciso ter pelo menos {MIN_PARTICIPANTS} participantes.</p>}
        </>
      )}

      {resendOpen && (
        <ConfirmDialog
          title="Reenviar e-mails do sorteio?"
          confirmLabel="Reenviar e-mails"
          busy={resend.busy}
          onCancel={() => {
            setResendOpen(false);
            resend.setError(null);
          }}
          onConfirm={() =>
            void resend.run(async () => {
              const r = await eventsApi.resendDrawEmails(event.id);
              setDone(`${r.queued} ${r.queued === 1 ? 'e-mail entrou' : 'e-mails entraram'} na fila de envio.`);
              setResendOpen(false);
            })
          }
        >
          <p>Todos os participantes receberão de novo o aviso de que o sorteio saiu. O resultado não é incluído no e-mail.</p>
          {resend.error && <Alert>{resend.error}</Alert>}
        </ConfirmDialog>
      )}
      {confirm && (
        <ConfirmDialog
          title={confirm === 'draw' ? 'Realizar o sorteio?' : 'Refazer o sorteio?'}
          confirmLabel={confirm === 'draw' ? 'Sim, sortear agora' : 'Sim, refazer'}
          busy={action.busy}
          onCancel={close}
          onConfirm={() =>
            void action.run(async () => {
              await (confirm === 'draw' ? eventsApi.draw(event.id) : eventsApi.redraw(event.id));
              setDone(redo || confirm === 'redraw' ? 'Sorteio refeito. Todos foram avisados por e-mail.' : 'Sorteio realizado. Todos foram avisados por e-mail.');
              close();
              reload();
            })
          }
        >
          <p>
            <strong>O sorteio é definitivo.</strong>{' '}
            {confirm === 'draw'
              ? 'Depois de feito, os cadastros são encerrados e ninguém consegue alterá-lo.'
              : 'Todos os pares atuais serão descartados e substituídos, e cada participante recebe um novo e-mail.'}
          </p>
          <p>
            <strong>Você, como organizador, não verá os pares.</strong> Para saber quem tirou, entre como participante com seu nome e PIN.
          </p>
          {action.error && <Alert>{action.error}</Alert>}
        </ConfirmDialog>
      )}
    </section>
  );
}
