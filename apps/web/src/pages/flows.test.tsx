import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mockFetch, unauth } from '../test/mockFetch';
import { renderApp } from '../test/render';

const publicEvent = { name: 'Natal', description: null, eventDate: '2026-12-24', giftValue: 50, signupDeadline: '2026-12-19', open: true, drawn: false };
const me = (drawn = false) => ({
  participant: { id: 1, name: 'Ana', email: 'a@x.com', isOrganizer: false },
  event: { name: 'Natal', description: null, eventDate: '2026-12-24', giftValue: 50, signupDeadline: '2026-12-19', drawn, publicToken: 'tok123' },
});

describe('PIN validation (register form)', () => {
  it('strips non-digits, caps at 4 and rejects short PINs without calling the API', async () => {
    const { calls } = mockFetch({ 'GET /organizers/me': unauth, 'GET /public/events/tok123': { json: publicEvent } });
    const user = userEvent.setup();
    renderApp('/e/tok123');
    await screen.findByRole('heading', { name: 'Natal' });
    await user.type(screen.getByLabelText('Seu nome'), 'Ana');
    await user.type(screen.getByLabelText('E-mail'), 'ana@example.com');
    const pin = screen.getByLabelText(/PIN de 4 dígitos/) as HTMLInputElement;
    expect(pin.inputMode).toBe('numeric');
    expect(pin.type).toBe('password');
    await user.type(pin, '12a345');
    expect(pin.value).toBe('1234');
    await user.clear(pin);
    await user.type(pin, '12');
    await user.click(screen.getByRole('button', { name: 'Participar' }));
    expect(await screen.findByText('O PIN deve ter exatamente 4 dígitos.')).toBeTruthy();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('shows a lockout message with minutes remaining on login', async () => {
    mockFetch({
      'GET /organizers/me': unauth,
      'GET /public/events/tok123': { json: { ...publicEvent, drawn: true, open: false } },
      'POST /public/events/tok123/login': { status: 423, json: { code: 'locked', message: 'l', details: { lockedUntil: new Date(Date.now() + 14 * 60_000 + 5000).toISOString() } } },
    });
    const user = userEvent.setup();
    renderApp('/e/tok123');
    await screen.findByText(/sorteio já foi realizado/);
    await user.type(screen.getByLabelText('Seu nome'), 'Ana');
    await user.type(screen.getByLabelText(/PIN/), '1234');
    await user.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(await screen.findByText(/bloqueado por excesso de tentativas. Tente novamente em 15 minutos/)).toBeTruthy();
  });
});

describe('route guards', () => {
  it('redirects anonymous organizer from /painel to the landing page', async () => {
    mockFetch({ 'GET /organizers/me': unauth });
    renderApp('/painel');
    expect(await screen.findByText('Entre para acessar o painel.')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Entrar' })).toBeTruthy();
  });

  it('lets an authenticated organizer see the dashboard (empty state)', async () => {
    mockFetch({ 'GET /organizers/me': { json: { id: 1, email: 'o@x.com' } }, 'GET /events': { json: [] } });
    renderApp('/painel');
    expect(await screen.findByText('Nenhum evento ainda')).toBeTruthy();
  });

  it('redirects a participant without session to the public event page', async () => {
    mockFetch({ 'GET /organizers/me': unauth, 'GET /me': unauth, 'GET /public/events/tok123': { json: publicEvent } });
    renderApp('/e/tok123/minha-lista');
    expect(await screen.findByText('Entre com seu nome e PIN para continuar.')).toBeTruthy();
  });

  it('rejects a participant session that belongs to another event', async () => {
    mockFetch({ 'GET /organizers/me': unauth, 'GET /me': { json: me() }, 'GET /public/events/outro': { json: publicEvent } });
    renderApp('/e/outro/minha-lista');
    expect(await screen.findByText('Entre com seu nome e PIN para continuar.')).toBeTruthy();
  });
});

describe('wishlist limit', () => {
  const wish = (i: number) => ({ id: i, title: `Item ${i}`, link: i === 1 ? 'https://loja.example/x' : null, photoUrl: null, position: i });
  it('disables adding at 5 items and removes after confirmation', async () => {
    let list = [1, 2, 3, 4, 5].map(wish);
    mockFetch({
      'GET /organizers/me': unauth,
      'GET /me': { json: me() },
      'GET /me/wishes': () => ({ json: list }),
      'DELETE /me/wishes/5': () => {
        list = list.filter((w) => w.id !== 5);
        return { status: 204 };
      },
    });
    const user = userEvent.setup();
    renderApp('/e/tok123/minha-lista');
    expect(await screen.findByText('5 de 5 ideias')).toBeTruthy();
    expect(screen.getByText(/atingiu o limite de 5 ideias/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Adicionar ideia' })).toBeNull();
    const link = screen.getByRole('link', { name: 'Ver na loja' });
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.getAttribute('target')).toBe('_blank');

    await user.click(screen.getByRole('button', { name: 'Remover Item 5' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Remover' }));
    expect(await screen.findByText('4 de 5 ideias')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Adicionar ideia' })).toBeTruthy();
  });

  it('does not render javascript: links as anchors', async () => {
    mockFetch({
      'GET /organizers/me': unauth,
      'GET /me': { json: me() },
      'GET /me/wishes': { json: [{ id: 1, title: '<b>x</b>', link: 'javascript:alert(1)', photoUrl: null, position: 1 }] },
    });
    renderApp('/e/tok123/minha-lista');
    expect(await screen.findByText('<b>x</b>')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Ver na loja' })).toBeNull();
  });
});

describe('reveal flow', () => {
  it('hides the name until the user taps reveal, then shows wishes', async () => {
    mockFetch({
      'GET /organizers/me': unauth,
      'GET /me': { json: me(true) },
      'GET /me/match': { json: { drawVersion: 1, receiver: { id: 2, name: 'Beto', wishes: [{ id: 9, title: 'Livro', link: 'https://l.example', photoUrl: '/api/photos/9', position: 1 }] } } },
    });
    const user = userEvent.setup();
    renderApp('/e/tok123/meu-amigo');
    const btn = await screen.findByRole('button', { name: 'Revelar meu amigo oculto' });
    expect(screen.queryByText('Beto')).toBeNull();
    await user.click(btn);
    expect(screen.getByText('Beto')).toBeTruthy();
    expect(screen.getByText('Livro')).toBeTruthy();
    expect(screen.getByRole('img', { name: /Livro/ }).getAttribute('src')).toBe('/api/photos/9');
    const a = screen.getByRole('link', { name: 'Abrir link da loja' });
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('shows "sorteio ainda não realizado" when not drawn', async () => {
    mockFetch({
      'GET /organizers/me': unauth,
      'GET /me': { json: me(false) },
      'GET /me/match': { status: 404, json: { code: 'not_drawn', message: 'x' } },
    });
    renderApp('/e/tok123/meu-amigo');
    await waitFor(() => expect(screen.getByText('Sorteio ainda não realizado')).toBeTruthy());
    expect(screen.queryByRole('button', { name: /Revelar/ })).toBeNull();
  });
});

describe('wish form photo failure (no duplicates)', () => {
  it('keeps the created wish, shows the photo error and retries the photo on the same wish', async () => {
    let list: unknown[] = [];
    let uploads = 0;
    const { calls } = mockFetch({
      'GET /organizers/me': unauth,
      'GET /me': { json: me() },
      'GET /me/wishes': () => ({ json: list }),
      'POST /me/wishes': () => {
        const w = { id: 11, title: 'Fone', link: null, photoUrl: null, position: 1 };
        list = [w];
        return { status: 201, json: w };
      },
      'PATCH /me/wishes/11': { json: { id: 11, title: 'Fone', link: null, photoUrl: null, position: 1 } },
      'PUT /me/wishes/11/photo': () => {
        uploads += 1;
        return uploads === 1
          ? { status: 415, json: { code: 'unsupported_image', message: 'x' } }
          : { json: { id: 11, title: 'Fone', link: null, photoUrl: '/api/photos/11', position: 1 } };
      },
    });
    const user = userEvent.setup();
    renderApp('/e/tok123/minha-lista');
    await user.type(await screen.findByLabelText('O que você gostaria de ganhar?'), 'Fone');
    const file = new File([new Uint8Array(10)], 'a.png', { type: 'image/png' });
    await user.upload(screen.getByLabelText(/Foto de referência/), file);
    await user.click(screen.getByRole('button', { name: 'Adicionar ideia' }));
    expect(await screen.findByText(/A ideia foi salva, mas a foto não/)).toBeTruthy();
    expect(screen.getByText('1 de 5 ideias')).toBeTruthy();
    // retry from the edit form: must PATCH the same wish, never POST a second one
    const editForm = screen.getByRole('form', { name: 'Editar Fone' });
    await user.upload(within(editForm).getByLabelText(/Foto de referência/), file);
    await user.click(within(editForm).getByRole('button', { name: 'Salvar ideia' }));
    await screen.findByRole('img', { name: /Fone/ });
    expect(calls.filter((c) => c.method === 'POST' && c.path === '/me/wishes')).toHaveLength(1);
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(1);
    expect(screen.getByText('1 de 5 ideias')).toBeTruthy();
  });
});

describe('401 handling and event switch', () => {
  it('sends the organizer to login when an API call returns 401', async () => {
    mockFetch({
      'GET /organizers/me': { json: { id: 1, email: 'o@x.com' } },
      'GET /events': { status: 401, json: { code: 'unauthenticated', message: 'x' } },
    });
    renderApp('/painel');
    expect(await screen.findByText('Entre para acessar o painel.')).toBeTruthy();
  });

  it('does not show the previous event data after switching publicToken', async () => {
    const meFor = (t: string, n: string) => ({ ...me(), event: { ...me().event, name: n, publicToken: t } });
    let current = meFor('aaa', 'Evento A');
    mockFetch({
      'GET /organizers/me': unauth,
      'GET /me': () => ({ json: current }),
      'GET /me/wishes': () => ({ json: current.event.publicToken === 'aaa' ? [{ id: 1, title: 'Só do A', link: null, photoUrl: null, position: 1 }] : [] }),
    });
    const { unmount } = renderApp('/e/aaa/minha-lista');
    expect(await screen.findByText('Só do A')).toBeTruthy();
    unmount();
    current = meFor('bbb', 'Evento B');
    renderApp('/e/bbb/minha-lista');
    await screen.findByText('Evento B');
    expect(screen.queryByText('Só do A')).toBeNull();
  });
});

describe('/verificar asks for the password', () => {
  const tok = 'a'.repeat(32);
  it('does not call the API on load and posts token + password on submit', async () => {
    const { calls } = mockFetch({ 'GET /organizers/me': unauth, 'POST /organizers/verify': { status: 204 } });
    const user = userEvent.setup();
    renderApp(`/verificar?token=${tok}`);
    const input = await screen.findByLabelText('Senha');
    expect((input as HTMLInputElement).autocomplete).toBe('current-password');
    expect(calls.some((c) => c.path === '/organizers/verify')).toBe(false);
    await user.type(input, 'segredo123');
    await user.click(screen.getByRole('button', { name: 'Confirmar e-mail' }));
    expect(await screen.findByText(/E-mail confirmado/)).toBeTruthy();
    expect(calls.find((c) => c.path === '/organizers/verify')?.body).toEqual({ token: tok, password: 'segredo123' });
    expect(screen.getByRole('link', { name: 'Entrar na minha conta' })).toBeTruthy();
  });

  it('shows invalid_token message (link or password) and keeps the form', async () => {
    mockFetch({ 'GET /organizers/me': unauth, 'POST /organizers/verify': { status: 400, json: { code: 'invalid_token', message: 'x' } } });
    const user = userEvent.setup();
    renderApp(`/verificar?token=${tok}`);
    await user.type(await screen.findByLabelText('Senha'), 'errada1234');
    await user.click(screen.getByRole('button', { name: 'Confirmar e-mail' }));
    expect(await screen.findByText(/Link inválido, expirado ou senha incorreta/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Confirmar e-mail' })).toBeTruthy();
  });

  it('shows the link error without ?token', async () => {
    mockFetch({ 'GET /organizers/me': unauth });
    renderApp('/verificar');
    expect(await screen.findByText(/link de confirmação está incompleto/)).toBeTruthy();
    expect(screen.queryByLabelText('Senha')).toBeNull();
  });
});
