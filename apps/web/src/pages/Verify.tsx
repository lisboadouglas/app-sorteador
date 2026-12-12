import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { organizerVerifySchema } from '@amigo/shared';
import { friendlyMessage } from '../api/client';
import { organizerApi } from '../api/endpoints';
import { Alert, Field, PageHeading } from '../components/ui';
import { MSG, validate, type FieldErrors } from '../lib/validate';

export function Verify() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const v = validate(organizerVerifySchema, { token, password }, { password: MSG.password, token: 'O link de confirmação está incompleto.' });
    if (!v.ok) return setErrors(v.errors);
    setErrors({});
    setBusy(true);
    try {
      await organizerApi.verify(v.data);
      setDone(true);
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <PageHeading title="Confirmar e-mail">Confirmação de e-mail</PageHeading>
      {!token ? (
        <>
          <Alert>O link de confirmação está incompleto ou é inválido. Abra o link completo do e-mail ou crie a conta novamente.</Alert>
          <Link className="btn btn-secondary" to="/">
            Voltar ao início
          </Link>
        </>
      ) : done ? (
        <>
          <Alert kind="success">E-mail confirmado! Sua conta está pronta.</Alert>
          <Link className="btn btn-primary" to="/">
            Entrar na minha conta
          </Link>
        </>
      ) : (
        <form onSubmit={(e) => void submit(e)} noValidate>
          <p>Digite a senha que você escolheu ao criar a conta para confirmar seu e-mail.</p>
          <div aria-live="assertive">{error && <Alert>{error}</Alert>}</div>
          {errors.token && <Alert>{errors.token}</Alert>}
          <Field label="Senha" error={errors.password}>
            {(p) => <input {...p} className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
          </Field>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Confirmando…' : 'Confirmar e-mail'}
          </button>
        </form>
      )}
    </div>
  );
}
