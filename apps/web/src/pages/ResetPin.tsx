import { useState, type FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { participantForgotPinSchema, participantResetPinSchema } from '@amigo/shared';
import { friendlyMessage } from '../api/client';
import { publicApi } from '../api/endpoints';
import { Alert, Field, PageHeading, PinField } from '../components/ui';
import { MSG, validate, type FieldErrors } from '../lib/validate';

export function ResetPin() {
  const { publicToken = '' } = useParams();
  const [params] = useSearchParams();
  const token = params.get('token');
  const back = `/e/${encodeURIComponent(publicToken)}`;
  return token ? <NewPin event={publicToken} token={token} back={back} /> : <RequestPin event={publicToken} back={back} />;
}

function RequestPin({ event, back }: { event: string; back: string }) {
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const v = validate(participantForgotPinSchema, { email }, { email: MSG.email });
    if (!v.ok) return setErrors(v.errors);
    setErrors({});
    setBusy(true);
    try {
      await publicApi.forgotPin(event, v.data.email);
      setSent(true);
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="card">
      <PageHeading title="Redefinir PIN">Esqueci meu PIN</PageHeading>
      {sent ? (
        <Alert kind="success">Se esse e-mail estiver cadastrado no evento, enviamos um link para criar um novo PIN. Ele vale por 1 hora.</Alert>
      ) : (
        <form onSubmit={(e) => void submit(e)} noValidate>
          <p>Informe o e-mail que você usou no cadastro.</p>
          {error && <Alert>{error}</Alert>}
          <Field label="E-mail" error={errors.email}>
            {(p) => <input {...p} className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
          </Field>
          <div className="btn-row">
            <button className="btn btn-primary" disabled={busy}>
              {busy ? 'Enviando…' : 'Enviar link'}
            </button>
            <Link to={back}>Voltar</Link>
          </div>
        </form>
      )}
    </div>
  );
}

function NewPin({ event, token, back }: { event: string; token: string; back: string }) {
  const [pin, setPin] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const v = validate(participantResetPinSchema, { token, pin }, { pin: MSG.pin });
    if (!v.ok) return setErrors(v.errors);
    setErrors({});
    setBusy(true);
    try {
      await publicApi.resetPin(event, v.data);
      setDone(true);
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="card">
      <PageHeading title="Novo PIN">Criar novo PIN</PageHeading>
      {done ? (
        <>
          <Alert kind="success">PIN alterado. Já pode entrar com o novo PIN.</Alert>
          <Link className="btn btn-primary" to={back}>
            Entrar no evento
          </Link>
        </>
      ) : (
        <form onSubmit={(e) => void submit(e)} noValidate>
          {error && <Alert>{error}</Alert>}
          <PinField label="Novo PIN de 4 dígitos" value={pin} onChange={setPin} error={errors.pin} autoComplete="new-password" />
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Salvando…' : 'Salvar PIN'}
          </button>
        </form>
      )}
    </div>
  );
}
