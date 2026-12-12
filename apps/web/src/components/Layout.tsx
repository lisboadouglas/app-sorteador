import { Link, NavLink, Outlet, useNavigate } from 'react-router';
import { useOrganizer, useParticipant } from '../session';

function Brand() {
  return (
    <Link to="/" className="brand" aria-label="Sorteador, página inicial">
      <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
        <rect x="4" y="13" width="24" height="15" rx="3" fill="currentColor" />
        <rect x="2" y="9" width="28" height="6" rx="2" fill="var(--gold)" />
        <rect x="14" y="9" width="4" height="19" fill="var(--paper)" opacity=".85" />
        <path d="M16 9c-5-6-10-3-7 0s7 0 7 0zm0 0c5-6 10-3 7 0s-7 0-7 0z" fill="none" stroke="var(--gold)" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <span>Sorteador</span>
    </Link>
  );
}

function Shell({ nav, children }: { nav?: React.ReactNode; children: React.ReactNode }) {
  return (
    <>
      <a className="skip-link" href="#conteudo">
        Ir para o conteúdo
      </a>
      <header className="site-header">
        <div className="wrap header-row">
          <Brand />
          {nav}
        </div>
      </header>
      <main id="conteudo" className="wrap main">
        {children}
      </main>
      <footer className="site-footer wrap">
        <p>
          Seus dados (nome, e-mail e fotos) são apagados 30 dias após o evento. <Link to="/privacidade">Política de privacidade</Link>
        </p>
      </footer>
    </>
  );
}

/** Public pages (landing, verification, participant public page). */
export function PublicLayout() {
  return (
    <Shell>
      <Outlet />
    </Shell>
  );
}

export function OrganizerLayout() {
  const { organizer, logout } = useOrganizer();
  const navigate = useNavigate();
  return (
    <Shell
      nav={
        <nav className="header-nav" aria-label="Organizador">
          <NavLink to="/painel" end>
            Meus eventos
          </NavLink>
          <span className="who" title={organizer?.email}>
            {organizer?.email}
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void logout().then(() => navigate('/', { replace: true }))}
          >
            Sair
          </button>
        </nav>
      }
    >
      <Outlet />
    </Shell>
  );
}

export function ParticipantLayout() {
  const { me, token, logout } = useParticipant();
  const navigate = useNavigate();
  const base = `/e/${encodeURIComponent(token)}`;
  return (
    <Shell
      nav={
        <nav className="header-nav" aria-label="Participante">
          <NavLink to={`${base}/minha-lista`}>Minha lista</NavLink>
          <NavLink to={`${base}/meu-amigo`}>Meu amigo</NavLink>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void logout().then(() => navigate(base, { replace: true }))}
          >
            Sair
          </button>
        </nav>
      }
    >
      <p className="eyebrow">{me.event.name}</p>
      <Outlet />
    </Shell>
  );
}
