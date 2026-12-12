import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Navigate, Outlet, useLocation, useParams } from 'react-router';
import { ApiError, setUnauthorizedHandler } from './api/client';
import { meApi, organizerApi } from './api/endpoints';
import type { Me } from './api/types';
import { ErrorState, Spinner } from './components/ui';

/* ---------- Organizer ---------- */
interface OrganizerCtx {
  status: 'loading' | 'anon' | 'authed';
  organizer: { id: number; email: string } | null;
  setOrganizer: (o: { id: number; email: string } | null) => void;
  logout: () => Promise<void>;
}
const OrgContext = createContext<OrganizerCtx | null>(null);

export function OrganizerProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ status: OrganizerCtx['status']; organizer: OrganizerCtx['organizer'] }>({
    status: 'loading',
    organizer: null,
  });
  useEffect(() => {
    let cancelled = false;
    organizerApi
      .me()
      .then((o) => !cancelled && setState({ status: 'authed', organizer: o }))
      .catch(() => !cancelled && setState({ status: 'anon', organizer: null }));
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    // Any 401 on an organizer-scoped call (events, logout) drops the session so the guard redirects to login.
    setUnauthorizedHandler((path) => {
      if (path.startsWith('/events') || path === '/organizers/logout') setState({ status: 'anon', organizer: null });
    });
    return () => setUnauthorizedHandler(null);
  }, []);
  const setOrganizer = useCallback(
    (o: OrganizerCtx['organizer']) => setState(o ? { status: 'authed', organizer: o } : { status: 'anon', organizer: null }),
    [],
  );
  const logout = useCallback(async () => {
    try {
      await organizerApi.logout();
    } finally {
      setState({ status: 'anon', organizer: null });
    }
  }, []);
  const value = useMemo(() => ({ ...state, setOrganizer, logout }), [state, setOrganizer, logout]);
  return <OrgContext.Provider value={value}>{children}</OrgContext.Provider>;
}

export function useOrganizer(): OrganizerCtx {
  const ctx = useContext(OrgContext);
  if (!ctx) throw new Error('OrganizerProvider ausente');
  return ctx;
}

/** Route guard: only authenticated organizers pass. */
export function RequireOrganizer() {
  const { status } = useOrganizer();
  const location = useLocation();
  if (status === 'loading') return <Spinner label="Verificando sua sessão…" />;
  if (status === 'anon') return <Navigate to="/" replace state={{ from: location.pathname, notice: 'Entre para acessar o painel.' }} />;
  return <Outlet />;
}

/* ---------- Participant ---------- */
export interface ParticipantCtx {
  me: Me;
  token: string;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}
const PartContext = createContext<ParticipantCtx | null>(null);

export function useParticipant(): ParticipantCtx {
  const ctx = useContext(PartContext);
  if (!ctx) throw new Error('Sessão de participante ausente');
  return ctx;
}

/** Route guard + provider for /e/:publicToken/* private pages. */
export function RequireParticipant() {
  const { publicToken = '' } = useParams();
  const [me, setMe] = useState<Me | null>(null);
  const [state, setState] = useState<'loading' | 'anon' | 'error'>('loading');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setMe(null);
    setState('loading');
    meApi
      .get()
      .then((m) => {
        if (cancelled) return;
        if (m.event.publicToken !== publicToken) {
          setMe(null);
          setState('anon');
        } else setMe(m);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setMe(null);
        setState(e instanceof ApiError && (e.status === 401 || e.status === 403) ? 'anon' : 'error');
      });
    return () => {
      cancelled = true;
    };
  }, [publicToken, tick]);

  const refresh = useCallback(async () => {
    setMe(await meApi.get());
  }, []);
  const logout = useCallback(async () => {
    try {
      await meApi.logout();
    } finally {
      setMe(null);
      setState('anon');
    }
  }, []);

  if (me && me.event.publicToken === publicToken) {
    // key: all page state (wishes, match) is discarded when switching events
    return (
      <PartContext.Provider key={publicToken} value={{ me, token: publicToken, refresh, logout }}>
        <Outlet />
      </PartContext.Provider>
    );
  }
  if (state === 'loading') return <Spinner label="Verificando seu acesso…" />;
  if (state === 'error') return <ErrorState message="Não foi possível verificar seu acesso." onRetry={() => setTick((t) => t + 1)} />;
  return <Navigate to={`/e/${encodeURIComponent(publicToken)}`} replace state={{ notice: 'Entre com seu nome e PIN para continuar.' }} />;
}
