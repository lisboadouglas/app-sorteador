import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { friendlyMessage } from '../api/client';
import { eventsApi } from '../api/endpoints';
import { PageHeading } from '../components/ui';
import { EventForm } from './EventForm';

export function NewEvent() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <p>
        <Link to="/painel">← Meus eventos</Link>
      </p>
      <PageHeading title="Novo evento">Novo evento</PageHeading>
      <div className="card">
        <EventForm
          submitLabel="Criar evento"
          error={error}
          busy={busy}
          onSubmit={async (input) => {
            setBusy(true);
            setError(null);
            try {
              const ev = await eventsApi.create(input);
              navigate(`/painel/${ev.id}`, { replace: true });
            } catch (e) {
              setError(friendlyMessage(e));
              setBusy(false);
            }
          }}
        />
      </div>
    </>
  );
}
