import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { organizerForgotSchema, organizerResetSchema } from '@amigo/shared';
import { friendlyMessage } from '../api/client';
import { organizerApi } from '../api/endpoints';
import { Alert, Field, PageHeading } from '../components/ui';
import { MSG, validate, type FieldErrors } from '../lib/validate';

export function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token');
  return token ? <NewPassword token={token} /> : <RequestReset />;
}

function RequestReset() {
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const v = validate(organizerForgotSchema, { email }, { email: MSG.email });
    if (!v.ok) return setErrors(v.errors);
    setErrors({});
    setBusy(true);
    try {
      await organizerApi.forgot(v.data.email);
      setSent(true);
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <PageHeading title="Redefinir senha">Esqueci minha senha</PageHeading>
      {sent ? (
        <Alert kind="success">Se existir uma conta com esse e-mail, enviamos um link para criar uma nova senha. Ele vale por 1 hora.</Alert>
      ) : (
        <form onSubmit={(e) => void submit(e)} noValidate>
          <p>Informe o e-mail da sua conta e enviaremos um link para criar uma nova senha.</p>
          {error && <Alert>{error}</Alert>}
          <Field label="E-mail" error={errors.email}>
            {(p) => <input {...p} className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
          </Field>
          <div className="btn-row">
            <button className="btn btn-primary" disabled={busy}>
              {busy ? 'Enviando…' : 'Enviar link'}
            </button>
            <Link to="/">Voltar</Link>
          </div>
        </form>
      )}
    </div>
  );
}

function NewPassword({ token }: { token: string }) {
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const v = validate(organizerResetSchema, { token, password }, { password: MSG.password, token: 'O link de redefinição é inválido.' });
    if (!v.ok) return setErrors(v.errors);
    setErrors({});
    setBusy(true);
    try {
      await organizerApi.reset(v.data);
      setDone(true);
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <PageHeading title="Nova senha">Criar nova senha</PageHeading>
      {done ? (
        <>
          <Alert kind="success">Senha alterada com sucesso.</Alert>
          <Link className="btn btn-primary" to="/">
            Entrar
          </Link>
        </>
      ) : (
        <form onSubmit={(e) => void submit(e)} noValidate>
          {error && <Alert>{error}</Alert>}
          {errors.token && <Alert>{errors.token}</Alert>}
          <Field label="Nova senha" error={errors.password} hint="Mínimo de 8 caracteres.">
            {(p) => <input {...p} className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
          </Field>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Salvando…' : 'Salvar nova senha'}
          </button>
        </form>
      )}
    </div>
  );
}
