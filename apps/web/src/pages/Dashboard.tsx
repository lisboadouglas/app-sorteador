import { Link } from 'react-router';
import { eventsApi } from '../api/endpoints';
import type { EventStatus } from '../api/types';
import { Badge, ErrorState, PageHeading, Spinner } from '../components/ui';
import { formatDate, formatMoney } from '../lib/format';
import { useAsync } from '../lib/useAsync';

export function statusBadge(status: EventStatus) {
  if (status === 'drawn') return <Badge tone="ok">Sorteio realizado</Badge>;
  if (status === 'needs_redraw') return <Badge tone="warn">Refazer sorteio</Badge>;
  return <Badge tone="gold">Cadastros abertos</Badge>;
}

export function Dashboard() {
  const events = useAsync(() => eventsApi.list(), []);
  return (
    <>
      <div className="page-head">
        <div>
          <p className="eyebrow">Organizador</p>
          <PageHeading title="Meus eventos">Meus eventos</PageHeading>
        </div>
        <Link className="btn btn-primary" to="/painel/novo">
          Novo evento
        </Link>
      </div>
      {events.loading && <Spinner label="Carregando seus eventos…" />}
      {events.error && <ErrorState message={events.error} onRetry={events.reload} />}
      {events.data && events.data.length === 0 && (
        <div className="card state-card">
          <h2>Nenhum evento ainda</h2>
          <p>Crie seu primeiro amigo oculto e compartilhe o link no grupo.</p>
          <Link className="btn btn-primary" to="/painel/novo">
            Criar evento
          </Link>
        </div>
      )}
      {events.data && events.data.length > 0 && (
        <ul className="event-list">
          {events.data.map((ev) => (
            <li key={ev.id} className="card event-card">
              <h2>
                <Link className="stretch" to={`/painel/${ev.id}`}>
                  {ev.name}
                </Link>
              </h2>
              <p style={{ margin: 0 }}>{statusBadge(ev.status)}</p>
              <dl className="meta">
                <dt>Data</dt>
                <dd>{formatDate(ev.eventDate)}</dd>
                <dt>Valor</dt>
                <dd>{formatMoney(ev.giftValue)}</dd>
              </dl>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
