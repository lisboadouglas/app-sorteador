import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { createEventViaApi, FIXTURE_PEOPLE, type ApiEvent } from '../support/api.js';
import { SUBJECT, advanceClock, dateFromNow, getMails, resetHarness, setClock, waitForMails, waitForMailsBySubject } from '../support/harness.js';
import { PASSWORD, loginParticipant } from '../support/ui.js';

const [FABIO, GINA, HUGO] = FIXTURE_PEOPLE as [(typeof FIXTURE_PEOPLE)[0], (typeof FIXTURE_PEOPLE)[0], (typeof FIXTURE_PEOPLE)[0]];
const IARA = { name: 'Iara Costa', email: 'iara@teste.local', pin: '7070' };

let harness: APIRequestContext;

test.beforeAll(async ({ playwright, baseURL }) => {
  harness = await playwright.request.newContext({ baseURL });
});
test.afterAll(async () => {
  await harness.dispose();
});
test.beforeEach(async () => {
  await resetHarness(harness);
});

async function loginOrganizer(page: Page, ev: ApiEvent): Promise<void> {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(ev.organizer.email);
  await page.getByLabel('Senha').fill(PASSWORD);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Meus eventos' })).toBeVisible();
}

const loginUrl = (ev: ApiEvent) => `/api/public/events/${ev.publicToken}/login`;

test('a. PINs errados simultâneos não passam de 5 verificações e o PIN certo fica recusado até o relógio avançar', async ({ baseURL, playwright }) => {
  const ev = await createEventViaApi(baseURL!, harness, { organizerEmail: 'conc-org@teste.local' });
  const attacker = await playwright.request.newContext({ baseURL });

  const results = await Promise.all(
    Array.from({ length: 30 }, () => attacker.post(loginUrl(ev), { data: { name: FABIO.name, pin: '0000' } })),
  );
  const statuses = results.map((r) => r.status());
  expect(statuses.every((s) => s === 401 || s === 423), `unexpected statuses: ${statuses.join(',')}`).toBe(true);
  expect(statuses.filter((s) => s === 401).length, 'wrong-PIN verifications allowed before the lock').toBeLessThanOrEqual(5);
  expect(statuses.filter((s) => s === 423).length).toBeGreaterThanOrEqual(25);

  const correct = await attacker.post(loginUrl(ev), { data: { name: FABIO.name, pin: FABIO.pin } });
  expect(correct.status()).toBe(423);
  expect(((await correct.json()) as { code: string }).code).toBe('locked');

  await advanceClock(harness, 14 * 60 * 1000);
  expect((await attacker.post(loginUrl(ev), { data: { name: FABIO.name, pin: FABIO.pin } })).status(), 'still locked at 14 min').toBe(423);

  await advanceClock(harness, 2 * 60 * 1000);
  expect((await attacker.post(loginUrl(ev), { data: { name: FABIO.name, pin: FABIO.pin } })).status()).toBe(200);
  await attacker.dispose();
});

test('b. nomes parecidos colidem no cadastro público (API 409 e mensagem na tela)', async ({ baseURL, page }) => {
  const joao = { name: 'João', email: 'joao@teste.local', pin: '1357' };
  const ev = await createEventViaApi(baseURL!, harness, { organizerEmail: 'names-org@teste.local', people: [joao] });
  const register = (name: string) =>
    harness.post(`/api/public/events/${ev.publicToken}/participants`, { data: { name, email: `x${Math.random().toString(36).slice(2)}@teste.local`, pin: '2468' } });

  const variants: Record<string, string> = {
    'maiúsculas': 'JOÃO',
    'forma decomposta (NFD)': 'João',
    'caractere invisível (zero-width space)': 'Jo​ão',
    'espaços nas pontas': '  João  ',
    'joiner invisível': 'João⁠',
  };
  for (const [label, name] of Object.entries(variants)) {
    const res = await register(name);
    expect(res.status(), `${label}: ${JSON.stringify(name)}`).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('name_taken');
  }

  await page.goto(`/e/${ev.publicToken}`);
  await page.getByLabel('Seu nome').fill('JOÃO');
  await page.getByLabel('E-mail').fill('outro-joao@teste.local');
  await page.getByLabel('PIN de 4 dígitos').fill('2468');
  await page.getByRole('button', { name: 'Participar' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Este nome já foi usado neste evento' })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/e/${ev.publicToken}$`));

  // login also resolves look-alike names to the same person
  const login = await harness.post(loginUrl(ev), { data: { name: 'JOÃO', pin: joao.pin } });
  expect(login.status()).toBe(200);
});

test('c. sessão antiga de participante deixa de valer depois de redefinir o PIN por e-mail', async ({ baseURL, page }) => {
  const ev = await createEventViaApi(baseURL!, harness, { organizerEmail: 'sess-org@teste.local' });
  await loginParticipant(page, ev.publicToken, GINA);
  await expect(page.getByRole('heading', { name: 'Minha lista de presentes' })).toBeVisible();
  expect((await page.request.get('/api/me')).status()).toBe(200);

  expect((await harness.post(`/api/public/events/${ev.publicToken}/forgot-pin`, { data: { email: GINA.email } })).status()).toBe(204);
  const [mail] = await waitForMails(harness, GINA.email, 1);
  const token = new URL(/https?:\/\/[^\s"<>]+/.exec(mail!.text)![0]).searchParams.get('token');
  expect((await harness.post(`/api/public/events/${ev.publicToken}/reset-pin`, { data: { token, pin: '6543' } })).status()).toBe(204);

  expect((await page.request.get('/api/me')).status(), 'old cookie after PIN reset').toBe(401);
  await page.goto(`/e/${ev.publicToken}/minha-lista`);
  await expect(page.getByText('Entre com seu nome e PIN para continuar.')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/e/${ev.publicToken}$`));

  await page.getByRole('tab', { name: 'Já me cadastrei' }).click();
  await page.getByLabel('Seu nome').fill(GINA.name);
  await page.getByLabel('PIN de 4 dígitos').fill('6543');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Minha lista de presentes' })).toBeVisible();
});

test('d. restrições exigem 4 participantes: com 3 a tela explica e a API devolve 422; com 4 funciona', async ({ baseURL, page }) => {
  const ev = await createEventViaApi(baseURL!, harness, { organizerEmail: 'excl-org@teste.local' });
  await loginOrganizer(page, ev);
  await page.goto(`/painel/${ev.eventId}`);
  await expect(page.getByRole('heading', { name: 'Participantes (3)' })).toBeVisible();
  await expect(page.getByText('Para criar restrições são necessários pelo menos 4 participantes')).toBeVisible();
  await expect(page.getByLabel('Primeira pessoa')).toHaveCount(0);

  const ids = ev.participantIds;
  const refused = await page.request.post(`/api/events/${ev.eventId}/exclusions`, { data: { aId: ids[FABIO.name], bId: ids[GINA.name] } });
  expect(refused.status()).toBe(422);
  expect(((await refused.json()) as { code: string }).code).toBe('exclusions_too_restrictive');

  const anon = await harness.post(`/api/public/events/${ev.publicToken}/participants`, { data: IARA });
  expect(anon.status()).toBe(201);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Participantes (4)' })).toBeVisible();
  await page.getByLabel('Primeira pessoa').selectOption({ label: FABIO.name });
  await page.getByLabel('Segunda pessoa').selectOption({ label: GINA.name });
  await page.getByRole('button', { name: 'Adicionar restrição' }).click();
  await expect(page.getByRole('list').filter({ hasText: FABIO.name }).filter({ hasText: GINA.name })).toBeVisible();

  // a second exclusion would leave someone with a single option: the UI surfaces the API message
  await page.getByLabel('Primeira pessoa').selectOption({ label: FABIO.name });
  await page.getByLabel('Segunda pessoa').selectOption({ label: HUGO.name });
  await page.getByRole('button', { name: 'Adicionar restrição' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'menos de 2 pessoas possíveis' })).toBeVisible();
});

test('e. reenviar e-mails do sorteio enfileira um e-mail por participante sem revelar o sorteado', async ({ baseURL, page, playwright }) => {
  const everyone = [FABIO, GINA, HUGO, IARA];
  const ev = await createEventViaApi(baseURL!, harness, { organizerEmail: 'resend-org@teste.local', people: everyone, draw: true });
  for (const p of everyone) await waitForMails(harness, p.email, 1);

  await loginOrganizer(page, ev);
  await page.goto(`/painel/${ev.eventId}`);
  await page.getByRole('button', { name: 'Reenviar e-mails do sorteio' }).click();
  const dialog = page.getByRole('dialog', { name: 'Reenviar e-mails do sorteio?' });
  await dialog.getByRole('button', { name: 'Reenviar e-mails' }).click();
  await expect(page.getByText('4 e-mails entraram na fila de envio.')).toBeVisible();

  const receivers = new Map<string, string>();
  for (const p of everyone) {
    const ctx = await playwright.request.newContext({ baseURL });
    expect((await ctx.post(loginUrl(ev), { data: { name: p.name, pin: p.pin } })).status()).toBe(200);
    receivers.set(p.name, ((await (await ctx.get('/api/me/match')).json()) as { receiver: { name: string } }).receiver.name);
    await ctx.dispose();
  }
  for (const p of everyone) {
    const mails = await waitForMails(harness, p.email, 2);
    expect(mails, `${p.name} gets one extra mail`).toHaveLength(2);
    const receiver = receivers.get(p.name)!;
    for (const m of mails) {
      const body = `${m.subject}\n${m.text}\n${m.html}`;
      expect(body, `mail to ${p.name} must not name the drawn friend`).not.toContain(receiver);
      expect(body).not.toContain(receiver.split(' ')[0]!);
    }
  }
  expect(await getMails(harness)).toHaveLength(1 + 4 * 2); // organizer verification mail + draw mail and resend mail for each of the 4 participants
});

test('f. prazo fecha às 23h59 de Brasília: texto visível e cadastro aberto até 02:59:59 UTC do dia seguinte', async ({ baseURL, page }) => {
  const ev = await createEventViaApi(baseURL!, harness, { organizerEmail: 'deadline-org@teste.local' });
  const deadline = await dateFromNow(harness, 15);
  const nextDay = new Date(Date.parse(`${deadline}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const register = (name: string) =>
    harness.post(`/api/public/events/${ev.publicToken}/participants`, { data: { name, email: `${name.split(' ')[0]!.toLowerCase()}@teste.local`, pin: '1010' } });
  const info = async () => (await (await harness.get(`/api/public/events/${ev.publicToken}`)).json()) as { open: boolean };

  await page.goto(`/e/${ev.publicToken}`);
  await expect(page.getByText('O cadastro fecha às 23h59 (horário de Brasília) do dia limite.')).toBeVisible();

  // 23:30 UTC of the deadline day and 02:59:00 UTC of the next day are both still before 23:59 in Brasília
  await setClock(harness, `${deadline}T23:30:00Z`);
  expect((await info()).open).toBe(true);
  await setClock(harness, `${nextDay}T02:59:00Z`);
  expect((await info()).open).toBe(true);
  expect((await register('Aberto Ainda')).status()).toBe(201);

  await setClock(harness, `${nextDay}T03:00:00Z`);
  expect((await info()).open).toBe(false);
  const late = await register('Fechado Agora');
  expect(late.status()).toBe(403);
  expect(((await late.json()) as { code: string }).code).toBe('signup_closed');

  await page.goto(`/e/${ev.publicToken}`);
  await expect(page.getByText('Os cadastros deste evento estão encerrados.')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Quero participar' })).toHaveCount(0);
});

test('g. CSRF: POST cross-origin é recusado mesmo com o caminho codificado (/%61pi)', async ({ playwright, baseURL }) => {
  const ctx = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { Origin: 'https://evil.example' } });
  const body = { email: 'vitima@teste.local', password: PASSWORD };
  for (const p of ['/api/organizers/login', '/%61pi/organizers/login', '/%61%70%69/organizers/login', '/api/%6Frganizers/login']) {
    const res = await ctx.post(p, { data: body });
    expect(res.status(), `POST ${p}`).toBe(403);
  }
  await ctx.dispose();
});

const tokenOf = (m: { text: string }) => new URL(/https?:\/\/[^\s"<>]+/.exec(m.text)![0]).searchParams.get('token')!;
const verifyPathOf = (m: { text: string }) => {
  const u = new URL(/https?:\/\/[^\s"<>]+/.exec(m.text)![0]);
  return u.pathname + u.search;
};

test('h. N1: re-cadastro do mesmo e-mail por um atacante não sequestra a conta da vítima', async ({ page, playwright, baseURL }) => {
  const email = 'vitima-org@teste.local';
  const VICTIM_PASSWORD = 'senha-da-vitima-1';
  const ATTACKER_PASSWORD = 'senha-do-atacante-2';
  const victim = await playwright.request.newContext({ baseURL });
  const attacker = await playwright.request.newContext({ baseURL });

  expect((await victim.post('/api/organizers/register', { data: { email, password: VICTIM_PASSWORD } })).status()).toBe(201);
  await waitForMailsBySubject(harness, email, SUBJECT.verify, 1);
  expect((await attacker.post('/api/organizers/register', { data: { email, password: ATTACKER_PASSWORD } })).status()).toBe(201);
  const [ownMail, attackerMail] = await waitForMailsBySubject(harness, email, SUBJECT.verify, 2);

  // the victim opens the link of the mail THEY asked for, types their own password on /verificar
  await page.goto(verifyPathOf(ownMail!));
  await page.getByLabel('Senha').fill(VICTIM_PASSWORD);
  await page.getByRole('button', { name: 'Confirmar e-mail' }).click();
  await expect(page.getByText('E-mail confirmado!')).toBeVisible();

  expect((await victim.post('/api/organizers/login', { data: { email, password: VICTIM_PASSWORD } })).status(), "victim's own password works").toBe(200);
  expect((await attacker.post('/api/organizers/login', { data: { email, password: ATTACKER_PASSWORD } })).status(), "attacker's password must not work").toBe(401);

  // after the first successful verification every remaining link is dead, even with the matching password
  const late = await attacker.post('/api/organizers/verify', { data: { token: tokenOf(attackerMail!), password: ATTACKER_PASSWORD } });
  expect(late.status()).toBe(400);
  expect(((await late.json()) as { code: string }).code).toBe('invalid_token');
  expect((await attacker.post('/api/organizers/login', { data: { email, password: ATTACKER_PASSWORD } })).status()).toBe(401);
  await victim.dispose();
  await attacker.dispose();
});

test('h2. N1: o link disparado pelo atacante não funciona com a senha da vítima', async ({ playwright, baseURL }) => {
  const email = 'vitima2-org@teste.local';
  const victim = await playwright.request.newContext({ baseURL });
  await victim.post('/api/organizers/register', { data: { email, password: 'senha-da-vitima-1' } });
  await victim.post('/api/organizers/register', { data: { email, password: 'senha-do-atacante-2' } });
  const [, attackerMail] = await waitForMailsBySubject(harness, email, SUBJECT.verify, 2);
  const res = await victim.post('/api/organizers/verify', { data: { token: tokenOf(attackerMail!), password: 'senha-da-vitima-1' } });
  expect(res.status()).toBe(400);
  expect(((await res.json()) as { code: string }).code).toBe('invalid_token');
  await victim.dispose();
});

test('h3. N1: e-mail não solicitado aberto sem saber a senha do atacante dá erro e a conta segue não verificada', async ({ page, playwright, baseURL }) => {
  const email = 'surpresa-org@teste.local';
  const ATTACKER_PASSWORD = 'senha-do-atacante-3';
  const attacker = await playwright.request.newContext({ baseURL });
  expect((await attacker.post('/api/organizers/register', { data: { email, password: ATTACKER_PASSWORD } })).status()).toBe(201);
  const [mail] = await waitForMailsBySubject(harness, email, SUBJECT.verify, 1);

  await page.goto(verifyPathOf(mail!));
  await page.getByLabel('Senha').fill('qualquer-senha-que-eu-chute');
  await page.getByRole('button', { name: 'Confirmar e-mail' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByText('E-mail confirmado!')).toHaveCount(0);

  const login = await attacker.post('/api/organizers/login', { data: { email, password: ATTACKER_PASSWORD } });
  expect(login.status()).toBe(403);
  expect(((await login.json()) as { code: string }).code).toBe('email_not_verified');
  await attacker.dispose();
});
