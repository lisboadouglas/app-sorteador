import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { participantLoginSchema, participantRegisterSchema } from '@amigo/shared';
import { friendlyMessage } from '../api/client';
import { publicApi } from '../api/endpoints';
import type { PublicEvent as PublicEventData } from '../api/types';
import { Alert, ErrorState, Field, PageHeading, PinField, Spinner } from '../components/ui';
import { formatDate, formatMoney } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { MSG, validate, type FieldErrors } from '../lib/validate';

export function PublicEvent() {
  const { publicToken = '' } = useParams();
  const q = useAsync(() => publicApi.event(publicToken), [publicToken]);
  if (q.loading) return <Spinner label="Carregando o evento…" />;
  if (q.error || !q.data) return <ErrorState message={q.error ?? 'Evento não encontrado.'} onRetry={q.code === 'not_found' ? undefined : q.reload} />;
  return <PublicEventView token={publicToken} ev={q.data} />;
}

function PublicEventView({ token, ev }: { token: string; ev: PublicEventData }) {
  const location = useLocation();
  const notice = (location.state as { notice?: string } | null)?.notice;
  const canRegister = ev.open && !ev.drawn;
  const [mode, setMode] = useState<'register' | 'login'>(canRegister ? 'register' : 'login');
  return (
    <div className="fade-in">
      <p className="eyebrow">Sorteador</p>
      <PageHeading title={ev.name}>{ev.name}</PageHeading>
      <section className="card" aria-label="Sobre o evento">
        <dl className="info-list">
          <div>
            <dt>Data</dt>
            <dd>{formatDate(ev.eventDate)}</dd>
          </div>
          <div>
            <dt>Valor sugerido</dt>
            <dd>{formatMoney(ev.giftValue)}</dd>
          </div>
          <div>
            <dt>Cadastros até</dt>
            <dd>
              {formatDate(ev.signupDeadline)}
              <span className="hint"> O cadastro fecha às 23h59 (horário de Brasília) do dia limite.</span>
            </dd>
          </div>
          {ev.description && (
            <div>
              <dt>Sobre</dt>
              <dd style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{ev.description}</dd>
            </div>
          )}
        </dl>
        {ev.drawn && <Alert kind="success">O sorteio já foi realizado. Entre com seu nome e PIN para ver seu amigo oculto.</Alert>}
        {!ev.drawn && !ev.open && <Alert kind="warn">Os cadastros deste evento estão encerrados. Quem já se cadastrou ainda pode entrar.</Alert>}
      </section>

      <section className="card" aria-label="Acesso ao evento">
        {notice && <Alert kind="info">{notice}</Alert>}
        <div className="tabs" role="tablist" aria-label="Acesso ao evento">
          {canRegister && (
            <button type="button" role="tab" id="tab-register" aria-selected={mode === 'register'} aria-controls="pub-panel" className="tab" onClick={() => setMode('register')}>
              Quero participar
            </button>
          )}
          <button type="button" role="tab" id="tab-login" aria-selected={mode === 'login'} aria-controls="pub-panel" className="tab" onClick={() => setMode('login')}>
            Já me cadastrei
          </button>
        </div>
        <div id="pub-panel" role="tabpanel" aria-labelledby={`tab-${mode}`}>
          {mode === 'register' && canRegister ? <RegisterForm token={token} /> : <LoginForm token={token} drawn={ev.drawn} />}
        </div>
      </section>
    </div>
  );
}

function RegisterForm({ token }: { token: string }) {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [pin, setPin] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const v = validate(participantRegisterSchema, { name, email, pin }, { name: MSG.name, email: MSG.email, pin: MSG.pin });
    if (!v.ok) return setErrors(v.errors);
    setErrors({});
    setBusy(true);
    try {
      await publicApi.register(token, v.data);
      navigate(`/e/${encodeURIComponent(token)}/minha-lista`);
    } catch (err) {
      setError(friendlyMessage(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate>
      {error && <Alert>{error}</Alert>}
      <Field label="Seu nome" error={errors.name} hint="É assim que os amigos vão te ver. Cada nome só pode ser usado uma vez no evento.">
        {(p) => <input {...p} className="input" autoComplete="name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <Field label="E-mail" error={errors.email} hint="Usado para avisar do sorteio e recuperar o PIN. Não aparece para os outros.">
        {(p) => <input {...p} className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
      </Field>
      <PinField value={pin} onChange={setPin} error={errors.pin} hint="Você usará nome e PIN para entrar depois. Guarde-o." autoComplete="new-password" />
      <button className="btn btn-primary" disabled={busy}>
        {busy ? 'Cadastrando…' : 'Participar'}
      </button>
    </form>
  );
}

function LoginForm({ token, drawn }: { token: string; drawn: boolean }) {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const v = validate(participantLoginSchema, { name, pin }, { name: MSG.name, pin: MSG.pin });
    if (!v.ok) return setErrors(v.errors);
    setErrors({});
    setBusy(true);
    try {
      await publicApi.login(token, v.data);
      navigate(`/e/${encodeURIComponent(token)}/${drawn ? 'meu-amigo' : 'minha-lista'}`);
    } catch (err) {
      setError(friendlyMessage(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate>
      {error && <Alert>{error}</Alert>}
      <Field label="Seu nome" error={errors.name}>
        {(p) => <input {...p} className="input" autoComplete="username" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <PinField value={pin} onChange={setPin} error={errors.pin} autoComplete="current-password" />
      <div className="btn-row">
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Entrando…' : 'Entrar'}
        </button>
        <Link to={`/e/${encodeURIComponent(token)}/redefinir-pin`}>Esqueci meu PIN</Link>
      </div>
    </form>
  );
}
