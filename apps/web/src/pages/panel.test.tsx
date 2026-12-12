import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mockFetch } from '../test/mockFetch';
import { renderApp } from '../test/render';

const detail = (status: string, n = 3) => ({
  id: 7, name: 'Natal', description: null, eventDate: '2026-12-24', giftValue: 50, signupDeadline: '2026-12-19',
  publicToken: 'tok123', publicUrl: 'http://x/e/tok123', status, drawnAt: null, drawVersion: 1,
  participants: Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `P${i + 1}`, email: `p${i + 1}@x.com`, isOrganizer: false, wishCount: i, viewedResult: false, locked: i === 0 })),
  exclusions: [],
});
const org = { 'GET /organizers/me': { json: { id: 1, email: 'o@x.com' } } };

describe('organizer panel', () => {
  it('requires explanatory confirmation before drawing and surfaces draw_impossible', async () => {
    const { calls } = mockFetch({
      ...org,
      'GET /events/7': { json: detail('open') },
      'POST /events/7/draw': { status: 409, json: { code: 'draw_impossible', message: 'x' } },
    });
    const user = userEvent.setup();
    renderApp('/painel/7');
    await user.click(await screen.findByRole('button', { name: 'Realizar sorteio' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/definitivo/)).toBeTruthy();
    expect(within(dialog).getByText(/não verá os pares/)).toBeTruthy();
    expect(calls.some((c) => c.path.endsWith('/draw'))).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Sim, sortear agora' }));
    expect(await within(dialog).findByText(/não existe sorteio possível/)).toBeTruthy();
  });

  it('disables the draw with fewer than 3 participants and shows badges', async () => {
    mockFetch({ ...org, 'GET /events/7': { json: detail('open', 2) } });
    renderApp('/painel/7');
    const btn = (await screen.findByRole('button', { name: 'Realizar sorteio' })) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(screen.getByText('Bloqueado')).toBeTruthy();
    expect(screen.getAllByText('Cadastrado').length).toBe(2);
  });

  it('offers redraw when the event needs it', async () => {
    mockFetch({ ...org, 'GET /events/7': { json: detail('needs_redraw') } });
    renderApp('/painel/7');
    expect(await screen.findByText(/sorteio anterior foi invalidado/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Refazer sorteio' })).toBeTruthy();
  });
});

describe('organizer participates', () => {
  it('goes straight to the wish list after participating (session set by the API)', async () => {
    const me = {
      participant: { id: 9, name: 'Org', email: 'o@x.com', isOrganizer: true },
      event: { name: 'Natal', description: null, eventDate: '2026-12-24', giftValue: 50, signupDeadline: '2026-12-19', drawn: false, publicToken: 'tok123' },
    };
    const { calls } = mockFetch({
      ...org,
      'GET /events/7': { json: detail('open') },
      'POST /events/7/participate': { status: 201, json: { participant: { id: 9, name: 'Org', email: 'o@x.com', isOrganizer: true } } },
      'GET /me': { json: me },
      'GET /me/wishes': { json: [] },
    });
    const user = userEvent.setup();
    renderApp('/painel/7');
    await user.type(await screen.findByLabelText('Seu nome no evento'), 'Org');
    await user.type(screen.getByLabelText('Seu e-mail'), 'o@x.com');
    await user.type(screen.getByLabelText('PIN de 4 dígitos'), '1234');
    await user.click(screen.getByRole('button', { name: 'Entrar no evento' }));
    expect(await screen.findByRole('heading', { name: 'Minha lista de presentes' })).toBeTruthy();
    expect(calls.find((c) => c.path === '/events/7/participate')?.body).toEqual({ name: 'Org', email: 'o@x.com', pin: '1234' });
  });
});

describe('fix round 1', () => {
  it('explains the exclusion rule and shows exclusions_too_restrictive', async () => {
    mockFetch({
      ...org,
      'GET /events/7': { json: detail('open', 4) },
      'POST /events/7/exclusions': { status: 422, json: { code: 'exclusions_too_restrictive', message: 'x' } },
    });
    const user = userEvent.setup();
    renderApp('/painel/7');
    expect(await screen.findByText(/pelo menos 4 participantes, e cada pessoa precisa ter ao menos 2/)).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('Primeira pessoa'), 'P1');
    await user.selectOptions(screen.getByLabelText('Segunda pessoa'), 'P2');
    await user.click(screen.getByRole('button', { name: 'Adicionar restrição' }));
    expect(await screen.findByText(/menos de 2 pessoas possíveis/)).toBeTruthy();
  });

  it('blocks exclusions with fewer than 4 participants', async () => {
    mockFetch({ ...org, 'GET /events/7': { json: detail('open', 3) } });
    renderApp('/painel/7');
    expect(await screen.findByText(/são necessários pelo menos 4 participantes/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Adicionar restrição' })).toBeNull();
  });

  it('shows the Brasília deadline copy and resends draw e-mails after confirming', async () => {
    const { calls } = mockFetch({
      ...org,
      'GET /events/7': { json: detail('drawn') },
      'POST /events/7/resend-draw-emails': { status: 202, json: { queued: 3 } },
    });
    const user = userEvent.setup();
    renderApp('/painel/7');
    expect(await screen.findByText(/23h59 \(horário de Brasília\)/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Reenviar e-mails do sorteio' }));
    expect(calls.some((c) => c.path.endsWith('resend-draw-emails'))).toBe(false);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reenviar e-mails' }));
    expect(await screen.findByText('3 e-mails entraram na fila de envio.')).toBeTruthy();
  });
});
