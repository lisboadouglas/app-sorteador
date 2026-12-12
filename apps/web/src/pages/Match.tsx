import { useState } from 'react';
import { Link } from 'react-router';
import { meApi } from '../api/endpoints';
import { Alert, ErrorState, PageHeading, Spinner } from '../components/ui';
import { safeHttpUrl } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useParticipant } from '../session';
import { WishPhoto } from './Wishes';

function GiftBox() {
  return (
    <svg className="gift-box" viewBox="0 0 64 64" aria-hidden="true">
      <rect x="8" y="26" width="48" height="30" rx="4" fill="#a4243b" />
      <rect x="4" y="18" width="56" height="12" rx="3" fill="#e3a93b" />
      <rect x="28" y="18" width="8" height="38" fill="#fbf6ec" />
      <path d="M32 18c-8-12-20-6-14 0s14 0 14 0zm0 0c8-12 20-6 14 0s-14 0-14 0z" fill="none" stroke="#e3a93b" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

export function Match() {
  const { token } = useParticipant();
  const q = useAsync(() => meApi.match(), []);
  const [revealed, setRevealed] = useState(false);
  const base = `/e/${encodeURIComponent(token)}`;

  return (
    <>
      <PageHeading title="Meu amigo oculto">Meu amigo oculto</PageHeading>
      {q.loading && <Spinner label="Buscando seu amigo oculto…" />}
      {!q.loading && q.code === 'not_drawn' && (
        <div className="card state-card">
          <h2>Sorteio ainda não realizado</h2>
          <p>O organizador ainda não fez o sorteio. Quando sair, você recebe um e-mail avisando. Enquanto isso, capriche na sua lista de presentes.</p>
          <Link className="btn btn-secondary" to={`${base}/minha-lista`}>
            Editar minha lista
          </Link>
        </div>
      )}
      {!q.loading && q.error && q.code !== 'not_drawn' && <ErrorState message={q.error} onRetry={q.reload} />}
      {q.data && (
        <>
          <section className="reveal" aria-live="polite">
            {!revealed ? (
              <>
                <GiftBox />
                <h2>Seu amigo oculto está esperando</h2>
                <p>Veja se não tem ninguém olhando a tela e toque para revelar.</p>
                <button type="button" className="btn btn-primary" onClick={() => setRevealed(true)}>
                  Revelar meu amigo oculto
                </button>
              </>
            ) : (
              <>
                <h2>Você tirou</h2>
                <p className="big-name">{q.data.receiver.name}</p>
                <button type="button" className="btn btn-ghost" style={{ color: '#fff', borderColor: '#fff', marginTop: '1rem' }} onClick={() => setRevealed(false)}>
                  Esconder
                </button>
              </>
            )}
          </section>
          {revealed && (
            <section className="fade-in" aria-labelledby="ideias-h">
              <h2 id="ideias-h">Ideias de presente de {q.data.receiver.name}</h2>
              {q.data.receiver.wishes.length === 0 ? (
                <Alert kind="info">{q.data.receiver.name} ainda não cadastrou ideias. Volte aqui mais tarde, a lista pode mudar.</Alert>
              ) : (
                <ul className="wish-list">
                  {q.data.receiver.wishes.map((w) => {
                    const url = safeHttpUrl(w.link);
                    return (
                      <li key={w.id} className={`card wish${w.photoUrl ? '' : ' no-photo'}`}>
                        {w.photoUrl && <WishPhoto wish={w} />}
                        <div>
                          <h3>{w.title}</h3>
                          {url && (
                            <p className="wish-link">
                              <a href={url} target="_blank" rel="noopener noreferrer">
                                Abrir link da loja
                              </a>
                            </p>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}
          <p className="muted">
            Quer ajustar suas próprias ideias? <Link to={`${base}/minha-lista`}>Editar minha lista</Link>
          </p>
        </>
      )}
    </>
  );
}
