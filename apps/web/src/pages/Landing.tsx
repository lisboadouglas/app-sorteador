import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { organizerLoginSchema, organizerRegisterSchema } from '@amigo/shared';
import { ApiError, friendlyMessage } from '../api/client';
import { organizerApi } from '../api/endpoints';
import { Alert, Field, PageHeading } from '../components/ui';
import { MSG, validate, type FieldErrors } from '../lib/validate';
import { useOrganizer } from '../session';

type Mode = 'login' | 'register';

export function Landing() {
  const { status, setOrganizer } = useOrganizer();
  const navigate = useNavigate();
  const location = useLocation();
  const notice = (location.state as { notice?: string } | null)?.notice;
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [registered, setRegistered] = useState(false);
  const [busy, setBusy] = useState(false);

  if (status === 'authed') return <Navigate to="/painel" replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const schema = mode === 'login' ? organizerLoginSchema : organizerRegisterSchema;
    const v = validate(schema, { email, password }, { email: MSG.email, password: MSG.password });
    if (!v.ok) {
      setErrors(v.errors);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      if (mode === 'register') {
        await organizerApi.register(v.data);
        setRegistered(true);
        setPassword('');
      } else {
        const r = await organizerApi.login(v.data);
        setOrganizer(r.organizer);
        const from = (location.state as { from?: string } | null)?.from;
        navigate(from && from.startsWith('/painel') ? from : '/painel', { replace: true });
      }
    } catch (err) {
      setFormError(friendlyMessage(err));
      if (err instanceof ApiError && err.code === 'validation_error') setFormError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="hero">
      <section>
        <p className="eyebrow">Para grupos de amigos, família e trabalho</p>
        <PageHeading title="Sorteador">Sorteador, do convite ao presente</PageHeading>
        <p className="lead">
          Crie o evento, mande um link no grupo e deixe o sorteio com a gente. Ninguém vê o resultado dos outros, nem você, que organiza.
        </p>
        <ol className="steps">
          <li>
            <span>
              <strong>Crie o evento</strong> com data, valor sugerido e prazo de cadastro.
            </span>
          </li>
          <li>
            <span>
              <strong>Compartilhe o link</strong>. Cada pessoa entra só com nome, e-mail e um PIN de 4 dígitos.
            </span>
          </li>
          <li>
            <span>
              <strong>Sorteie com um clique</strong>. Cada um descobre seu amigo e vê as ideias de presente dele.
            </span>
          </li>
        </ol>
      </section>

      <section className="card" aria-label="Acesso do organizador">
        <div className="tabs" role="tablist" aria-label="Acesso do organizador">
          {(['login', 'register'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              id={`tab-${m}`}
              aria-selected={mode === m}
              aria-controls="org-panel"
              className="tab"
              onClick={() => {
                setMode(m);
                setErrors({});
                setFormError(null);
                setRegistered(false);
              }}
            >
              {m === 'login' ? 'Entrar' : 'Criar conta'}
            </button>
          ))}
        </div>
        <div id="org-panel" role="tabpanel" aria-labelledby={`tab-${mode}`}>
          {notice && <Alert kind="info">{notice}</Alert>}
          {registered ? (
            <Alert kind="success">
              Conta criada. Enviamos um e-mail de confirmação para <strong>{email}</strong>. Clique no link da mensagem e depois entre aqui.
            </Alert>
          ) : (
            <form onSubmit={(e) => void submit(e)} noValidate>
              {formError && <Alert>{formError}</Alert>}
              <Field label="E-mail" error={errors.email}>
                {(p) => (
                  <input {...p} className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                )}
              </Field>
              <Field
                label="Senha"
                error={errors.password}
                {...(mode === 'register' ? { hint: 'Mínimo de 8 caracteres.' } : {})}
              >
                {(p) => (
                  <input
                    {...p}
                    className="input"
                    type="password"
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                )}
              </Field>
              <div className="btn-row">
                <button className="btn btn-primary" type="submit" disabled={busy}>
                  {busy ? 'Aguarde…' : mode === 'login' ? 'Entrar' : 'Criar conta'}
                </button>
                {mode === 'login' && <Link to="/redefinir-senha">Esqueci minha senha</Link>}
              </div>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}
