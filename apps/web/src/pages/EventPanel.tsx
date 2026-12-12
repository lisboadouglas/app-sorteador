import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { eventsApi } from '../api/endpoints';
import type { EventDetail } from '../api/types';
import { Alert, ConfirmDialog, ErrorState, PageHeading, Spinner } from '../components/ui';
import { formatDate, formatMoney } from '../lib/format';
import { useAction } from '../lib/useAction';
import { useAsync } from '../lib/useAsync';
import { statusBadge } from './Dashboard';
import { EventForm } from './EventForm';
import { DrawCard } from './panel/DrawCard';
import { ExclusionsCard } from './panel/ExclusionsCard';
import { ParticipantsCard } from './panel/ParticipantsCard';
import { ParticipateCard } from './panel/ParticipateCard';

function ShareCard({ event }: { event: EventDetail }) {
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const url = event.publicUrl || `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/+$/, '')}/e/${event.publicToken}`;
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
  }
  return (
    <section className="card" aria-labelledby="link-h">
      <h2 id="link-h">Link para compartilhar</h2>
      <p className="muted">Envie no grupo do WhatsApp. Cada pessoa se cadastra sozinha.</p>
      <div className="share">
        <input className="input" readOnly value={url} aria-label="Link público do evento" onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className="btn btn-secondary" onClick={() => void copy()}>
          Copiar link
        </button>
      </div>
      <div aria-live="polite">
        {copied === 'ok' && <p className="field-error" style={{ color: 'var(--ok)' }}>Link copiado!</p>}
        {copied === 'fail' && <p className="field-error">Não foi possível copiar automaticamente. Selecione o link e copie manualmente.</p>}
      </div>
    </section>
  );
}

function EditCard({ event, reload }: { event: EventDetail; reload: () => void }) {
  const action = useAction();
  const [saved, setSaved] = useState(false);
  if (event.status !== 'open') {
    return (
      <p className="muted">
        Os dados do evento não podem mais ser editados depois do sorteio.
      </p>
    );
  }
  return (
    <details className="card">
      <summary>Editar dados do evento</summary>
      {saved && <Alert kind="success">Alterações salvas.</Alert>}
      <EventForm
        submitLabel="Salvar alterações"
        busy={action.busy}
        error={action.error}
        initial={{
          name: event.name,
          description: event.description ?? '',
          eventDate: event.eventDate,
          giftValue: event.giftValue === null ? '' : String(event.giftValue).replace('.', ','),
          signupDeadline: event.signupDeadline,
        }}
        onSubmit={async (input) => {
          const ok = await action.run(async () => {
            await eventsApi.update(event.id, input);
            return true;
          });
          if (ok) {
            setSaved(true);
            reload();
          }
        }}
      />
    </details>
  );
}

export function EventPanel() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const q = useAsync(() => eventsApi.get(id), [id]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const del = useAction();

  if (q.loading && !q.data) return <Spinner label="Carregando o evento…" />;
  if (q.error && !q.data) {
    return (
      <>
        <p>
          <Link to="/painel">← Meus eventos</Link>
        </p>
        <ErrorState message={q.error} onRetry={q.reload} />
      </>
    );
  }
  const event = q.data;
  if (!event) return null;

  return (
    <>
      <p>
        <Link to="/painel">← Meus eventos</Link>
      </p>
      <div className="page-head">
        <div>
          <p className="eyebrow">{statusBadge(event.status)}</p>
          <PageHeading title={event.name}>{event.name}</PageHeading>
        </div>
      </div>
      {q.error && <Alert>{q.error}</Alert>}
      <section className="card" aria-label="Dados do evento">
        <dl className="info-list">
          <div>
            <dt>Data</dt>
            <dd>{formatDate(event.eventDate)}</dd>
          </div>
          <div>
            <dt>Valor sugerido</dt>
            <dd>{formatMoney(event.giftValue)}</dd>
          </div>
          <div>
            <dt>Cadastros até</dt>
            <dd>
              {formatDate(event.signupDeadline)}
              <span className="hint"> O cadastro fecha às 23h59 (horário de Brasília) do dia limite.</span>
            </dd>
          </div>
          {event.description && (
            <div>
              <dt>Descrição</dt>
              <dd style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{event.description}</dd>
            </div>
          )}
        </dl>
      </section>
      <ShareCard event={event} />
      <ParticipantsCard event={event} reload={q.reload} />
      <ParticipateCard event={event} reload={q.reload} />
      {event.status !== 'drawn' && <ExclusionsCard event={event} reload={q.reload} />}
      <DrawCard event={event} reload={q.reload} />
      <EditCard event={event} reload={q.reload} />
      <section className="card danger-zone" aria-labelledby="excluir-h">
        <h2 id="excluir-h">Excluir evento</h2>
        <p className="muted">Apaga o evento, participantes, listas e fotos. Não dá para desfazer.</p>
        <button type="button" className="btn btn-danger" onClick={() => setConfirmDelete(true)}>
          Excluir evento
        </button>
      </section>
      {confirmDelete && (
        <ConfirmDialog
          title="Excluir este evento?"
          confirmLabel="Excluir definitivamente"
          danger
          busy={del.busy}
          onCancel={() => {
            setConfirmDelete(false);
            del.setError(null);
          }}
          onConfirm={() =>
            void del.run(async () => {
              await eventsApi.remove(event.id);
              navigate('/painel', { replace: true });
            })
          }
        >
          <p>
            <strong>{event.name}</strong>, todos os participantes, listas de presentes e fotos serão apagados para sempre.
          </p>
          {del.error && <Alert>{del.error}</Alert>}
        </ConfirmDialog>
      )}
    </>
  );
}

