import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { PHOTO_MAX_BYTES, WISH_LIMIT, wishItemSchema } from '@amigo/shared';
import { friendlyMessage } from '../api/client';
import { meApi } from '../api/endpoints';
import type { Wish } from '../api/types';
import { Alert, ConfirmDialog, ErrorState, Field, PageHeading, Spinner } from '../components/ui';
import { safeHttpUrl } from '../lib/format';
import { useAction } from '../lib/useAction';
import { useAsync } from '../lib/useAsync';
import { MSG, validate, type FieldErrors } from '../lib/validate';
import { useParticipant } from '../session';

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export function checkPhoto(file: File): string | null {
  if (!PHOTO_TYPES.includes(file.type)) return 'Use uma foto JPEG, PNG ou WebP.';
  if (file.size > PHOTO_MAX_BYTES) return `A foto deve ter no máximo ${Math.round(PHOTO_MAX_BYTES / 1024 / 1024)} MB.`;
  return null;
}

export function WishPhoto({ wish, version }: { wish: Wish; version?: number }) {
  if (!wish.photoUrl) return null;
  const src = version ? `${wish.photoUrl}?v=${version}` : wish.photoUrl;
  return <img src={src} alt={`Foto de referência: ${wish.title}`} loading="lazy" />;
}

function WishForm({
  wish,
  onSaved,
  onPartial,
  onCancel,
  initialError,
}: {
  wish?: Wish;
  onSaved: (w: Wish) => void;
  /** The wish was saved but the photo step failed: parent keeps it and reopens it for a photo retry. */
  onPartial: (w: Wish, message: string) => void;
  onCancel?: () => void;
  initialError?: string | null;
}) {
  const [title, setTitle] = useState(wish?.title ?? '');
  const [link, setLink] = useState(wish?.link ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const action = useAction();
  const titleRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!file || typeof URL.createObjectURL !== 'function') {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL?.(url);
  }, [file]);

  function onFile(f: File | undefined) {
    if (!f) return;
    const problem = checkPhoto(f);
    setPhotoError(problem);
    if (problem) {
      setFile(null);
      if (fileRef.current) fileRef.current.value = '';
      return;
    }
    setFile(f);
    setRemovePhoto(false);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const v = validate(wishItemSchema, { title, link: link.trim() || null }, { title: MSG.title, link: MSG.link });
    if (!v.ok) {
      setErrors(v.errors);
      titleRef.current?.focus();
      return;
    }
    setErrors({});
    const created = await action.run(() => (wish ? meApi.updateWish(wish.id, v.data) : meApi.addWish(v.data)));
    if (!created) return;
    let saved = created;
    try {
      if (removePhoto && wish?.photoUrl && !file) saved = await meApi.removePhoto(created.id);
      if (file) saved = await meApi.uploadPhoto(created.id, file);
    } catch (err) {
      onPartial(created, `A ideia foi salva, mas a foto não: ${friendlyMessage(err)} Escolha a foto de novo e salve para tentar outra vez.`);
      setFile(null);
      if (fileRef.current) fileRef.current.value = '';
      if (!wish) {
        setTitle('');
        setLink('');
      }
      return;
    }
    onSaved(saved);
    if (!wish) {
      setTitle('');
      setLink('');
      setFile(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  const shownPhoto = preview ?? (!removePhoto ? wish?.photoUrl : null) ?? null;

  return (
    <form onSubmit={(e) => void submit(e)} noValidate aria-label={wish ? `Editar ${wish.title}` : 'Nova ideia de presente'}>
      {(action.error ?? initialError) && <Alert>{action.error ?? initialError}</Alert>}
      <Field label="O que você gostaria de ganhar?" error={errors.title}>
        {(p) => <input {...p} ref={titleRef} className="input" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />}
      </Field>
      <Field label="Link da loja (opcional)" error={errors.link} hint="Começa com https://">
        {(p) => <input {...p} className="input" inputMode="url" autoComplete="off" value={link} onChange={(e) => setLink(e.target.value)} />}
      </Field>
      <div className="photo-row">
        {shownPhoto && <img className="photo-preview" src={shownPhoto} alt="Pré-visualização da foto" />}
        <Field label="Foto de referência (opcional)" error={photoError ?? undefined} hint="JPEG, PNG ou WebP, até 5 MB.">
          {(p) => (
            <input {...p} ref={fileRef} className="input" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => onFile(e.target.files?.[0])} />
          )}
        </Field>
      </div>
      {wish?.photoUrl && !file && (
        <p>
          <button type="button" className="btn-link" onClick={() => setRemovePhoto((r) => !r)} aria-pressed={removePhoto}>
            {removePhoto ? 'Manter a foto atual' : 'Remover a foto atual'}
          </button>
        </p>
      )}
      <div className="btn-row">
        <button className="btn btn-primary" disabled={action.busy}>
          {action.busy ? 'Salvando…' : wish ? 'Salvar ideia' : 'Adicionar ideia'}
        </button>
        {onCancel && (
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Cancelar
          </button>
        )}
      </div>
    </form>
  );
}

export function Wishes() {
  const { me } = useParticipant();
  const q = useAsync(() => meApi.wishes(), []);
  const [editing, setEditing] = useState<number | null>(null);
  const [removing, setRemoving] = useState<Wish | null>(null);
  const [newFormKey, setNewFormKey] = useState(0);
  const [partial, setPartial] = useState<{ id: number; message: string } | null>(null);
  const [versions, setVersions] = useState<Record<number, number>>({});
  const remove = useAction();
  const wishes = q.data ?? [];
  const full = wishes.length >= WISH_LIMIT;

  function saved(w: Wish) {
    q.setData((prev) => {
      const list = prev ?? [];
      return list.some((x) => x.id === w.id) ? list.map((x) => (x.id === w.id ? w : x)) : [...list, w];
    });
    setVersions((v) => ({ ...v, [w.id]: Date.now() }));
    setEditing(null);
    setPartial(null);
  }

  function savedWithoutPhoto(w: Wish, message: string) {
    q.setData((prev) => {
      const list = prev ?? [];
      return list.some((x) => x.id === w.id) ? list.map((x) => (x.id === w.id ? w : x)) : [...list, w];
    });
    setPartial({ id: w.id, message });
    setEditing(w.id);
    setNewFormKey((k) => k + 1);
  }

  return (
    <>
      <PageHeading title="Minha lista">Minha lista de presentes</PageHeading>
      <p className="muted">
        Olá, {me.participant.name}! Cadastre até {WISH_LIMIT} ideias com foto e link. Só quem tirar você no sorteio vai ver. Você pode editar a lista a qualquer momento, até depois do sorteio.
      </p>
      {me.event.drawn && (
        <Alert kind="success">
          O sorteio já saiu! <Link to={`/e/${encodeURIComponent(me.event.publicToken)}/meu-amigo`}>Ver meu amigo oculto</Link>
        </Alert>
      )}
      {q.loading && !q.data && <Spinner label="Carregando sua lista…" />}
      {q.error && !q.data && <ErrorState message={q.error} onRetry={q.reload} />}
      {q.data && (
        <>
          <p className="counter" aria-live="polite">
            {wishes.length} de {WISH_LIMIT} ideias
          </p>
          {wishes.length === 0 && (
            <div className="card">
              <p>Sua lista está vazia. Adicione a primeira ideia abaixo para ajudar quem te tirar.</p>
            </div>
          )}
          <ul className="wish-list">
            {wishes.map((w) => {
              const url = safeHttpUrl(w.link);
              return (
                <li key={w.id} className={`card wish${w.photoUrl ? '' : ' no-photo'}`}>
                  {editing === w.id ? (
                    <div style={{ gridColumn: '1 / -1' }}>
                      <WishForm
                        key={`${w.id}-${partial?.id === w.id ? 'retry' : 'edit'}`}
                        wish={w}
                        onSaved={saved}
                        onPartial={savedWithoutPhoto}
                        onCancel={() => {
                          setEditing(null);
                          setPartial(null);
                        }}
                        initialError={partial?.id === w.id ? partial.message : null}
                      />
                    </div>
                  ) : (
                    <>
                      {w.photoUrl && <WishPhoto wish={w} {...(versions[w.id] ? { version: versions[w.id]! } : {})} />}
                      <div>
                        <h3>{w.title}</h3>
                        {url && (
                          <p className="wish-link">
                            <a href={url} target="_blank" rel="noopener noreferrer">
                              Ver na loja
                            </a>
                          </p>
                        )}
                      </div>
                      <div className="btn-row wish-actions">
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(w.id)} aria-label={`Editar ${w.title}`}>
                          Editar
                        </button>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRemoving(w)} aria-label={`Remover ${w.title}`}>
                          Remover
                        </button>
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          <section className="card" aria-labelledby="nova-h">
            <h2 id="nova-h">Nova ideia</h2>
            {full ? (
              <Alert kind="info">Você atingiu o limite de {WISH_LIMIT} ideias. Remova uma para adicionar outra.</Alert>
            ) : (
              <WishForm key={newFormKey} onSaved={saved} onPartial={savedWithoutPhoto} />
            )}
          </section>
        </>
      )}
      {removing && (
        <ConfirmDialog
          title="Remover esta ideia?"
          confirmLabel="Remover"
          danger
          busy={remove.busy}
          onCancel={() => {
            setRemoving(null);
            remove.setError(null);
          }}
          onConfirm={() =>
            void remove.run(async () => {
              await meApi.removeWish(removing.id);
              q.setData((prev) => (prev ?? []).filter((x) => x.id !== removing.id));
              setRemoving(null);
            })
          }
        >
          <p>
            <strong>{removing.title}</strong> e a foto dela serão apagadas.
          </p>
          {remove.error && <Alert>{remove.error}</Alert>}
        </ConfirmDialog>
      )}
    </>
  );
}
