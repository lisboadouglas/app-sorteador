import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { advanceClock, dateFromNow, getMails, resetHarness, setClock, uploadedFiles, waitForMails } from '../support/harness.js';
import { jpegFixture, pngFixture } from '../support/images.js';
import {
  PASSWORD,
  addWish,
  closePlayer,
  finishTest,
  createEventViaUi,
  loginParticipant,
  newPlayer,
  registerAndLoginOrganizer,
  registerParticipant,
  type Person,
  type PlayerSession,
} from '../support/ui.js';

const ORG_EMAIL = 'organizadora@teste.local';
const EVENT_NAME = 'Natal da Firma';

const ALICE: Person = { name: 'Alice Souza', email: 'alice@teste.local', pin: '1111' };
const BRUNO: Person = { name: 'Bruno Lima', email: 'bruno@teste.local', pin: '2222' };
const CARLA: Person = { name: 'Carla Dias', email: 'carla@teste.local', pin: '3333' };
const DIEGO: Person = { name: 'Diego Rocha', email: 'diego@teste.local', pin: '4444' };
const ELISA: Person = { name: 'Elisa Mendes', email: 'elisa@teste.local', pin: '5555' };
const EVERYONE = [ALICE, BRUNO, CARLA, DIEGO, ELISA];

const WISHES: Record<string, { title: string; link: string; photo: boolean }[]> = {
  [ALICE.name]: [
    { title: 'Livro de receitas', link: 'https://loja.example.com/livro', photo: true },
    { title: 'Caneca térmica', link: '', photo: false },
  ],
  [BRUNO.name]: [{ title: 'Fone de ouvido', link: 'https://loja.example.com/fone', photo: true }],
  [CARLA.name]: [{ title: 'Planta suculenta', link: 'https://loja.example.com/planta', photo: true }],
  [DIEGO.name]: [{ title: 'Jogo de tabuleiro', link: 'https://loja.example.com/jogo', photo: true }],
  [ELISA.name]: [{ title: 'Garrafa de café', link: 'https://loja.example.com/garrafa', photo: true }],
};

const firstName = (p: Person) => p.name.split(' ')[0]!;

test.describe.configure({ mode: 'serial' });

test.describe('amigo oculto: fluxo completo', () => {
  let eventId = '';
  let publicToken = '';
  let eventDate = '';
  let organizerPage: Page;
  let organizerCtx: Awaited<ReturnType<typeof newPlayer>>;
  const players = new Map<string, PlayerSession>();
  let harness: APIRequestContext;
  let pairs = new Map<string, string>(); // giver -> receiver
  let versions = new Map<string, number>();

  let browser: Browser;
  let base: string;
  const np = (person: Person) => newPlayer(browser, person, { baseURL: base });

  test.beforeAll(async ({ playwright, baseURL }) => {
    base = baseURL!;
    browser = await playwright.chromium.launch();
    harness = await playwright.request.newContext({ baseURL });
    await resetHarness(harness);
  });

  test.afterEach(async ({}, testInfo) => {
    await finishTest(testInfo);
  });

  test.afterAll(async () => {
    for (const p of players.values()) await closePlayer(p);
    if (organizerCtx) await closePlayer(organizerCtx);
    await browser.close();
    await harness.dispose();
  });

  async function revealFriend(p: PlayerSession): Promise<string> {
    await p.page.goto(`/e/${publicToken}/meu-amigo`);
    await p.page.getByRole('button', { name: 'Revelar meu amigo oculto' }).click();
    const receiver = (await p.page.locator('.big-name').innerText()).trim();
    return receiver;
  }

  async function collectPairs(who: Person[]): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    for (const person of who) result.set(person.name, await revealFriend(players.get(person.name)!));
    return result;
  }

  function expectValidDraw(drawn: Map<string, string>, who: Person[]): void {
    const names = who.map((p) => p.name);
    expect([...drawn.keys()].sort()).toEqual([...names].sort());
    // permutation: every participant is drawn exactly once
    expect([...drawn.values()].sort()).toEqual([...names].sort());
    for (const [giver, receiver] of drawn) {
      expect(receiver, `${giver} must not draw self`).not.toBe(giver);
      const pair = new Set([giver, receiver]);
      const excluded = pair.has(ALICE.name) && pair.has(BRUNO.name);
      expect(excluded, `${giver} -> ${receiver} violates the Alice/Bruno exclusion`).toBe(false);
    }
  }

  test('1. organizador se cadastra, confirma o e-mail, entra e cria o evento respeitando a regra de 5 dias', async () => {
    organizerCtx = await np({ name: 'organizadora', email: ORG_EMAIL, pin: '0000' });
    organizerPage = organizerCtx.page;
    await registerAndLoginOrganizer(organizerPage, harness, ORG_EMAIL);

    eventDate = await dateFromNow(harness, 20);
    const tooLate = await dateFromNow(harness, 16); // event_date - 4 days
    const maxOk = await dateFromNow(harness, 15); // event_date - 5 days

    const created = await createEventViaUi(
      organizerPage,
      { name: EVENT_NAME, description: 'Troca de presentes da firma', eventDate, giftValue: '50,00' },
      async (page) => {
        await page.getByLabel('Prazo para cadastro').fill(tooLate);
        await expect(page.getByRole('alert').filter({ hasText: 'O prazo de cadastro deve ser até' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Criar evento' })).toBeDisabled();
        await page.getByLabel('Prazo para cadastro').fill(maxOk);
        await expect(page.getByRole('alert').filter({ hasText: 'O prazo de cadastro deve ser até' })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Criar evento' })).toBeEnabled();
      },
    );
    eventId = created.eventId;
    publicToken = created.publicToken;

    // The server enforces the same rule independently of the UI.
    const bad = await organizerPage.request.post('/api/events', {
      data: { name: 'Prazo ruim', description: null, eventDate, giftValue: 10, signupDeadline: tooLate },
    });
    expect(bad.status()).toBe(422);
    await expect(organizerPage.getByText(EVENT_NAME).first()).toBeVisible();
  });

  test('2. quatro participantes se cadastram em contextos separados e montam suas listas com link e foto', async () => {
    const ctxs = await Promise.all([ALICE, BRUNO, CARLA, DIEGO].map((p) => np(p)));
    for (const [i, p] of ctxs.entries()) {
      players.set(p.person.name, p);
      await registerParticipant(p.page, publicToken, p.person);
      for (const w of WISHES[p.person.name]!) {
        const photo = w.photo ? (i % 2 === 0 ? await pngFixture(i + 1) : await jpegFixture(i + 1)) : undefined;
        await addWish(p.page, { title: w.title, link: w.link, ...(photo ? { photo } : {}) });
      }
      const withPhoto = WISHES[p.person.name]!.filter((w) => w.photo);
      for (const w of withPhoto) {
        const img = p.page.getByRole('img', { name: `Foto de referência: ${w.title}` });
        await expect(img).toBeVisible();
        await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
      }
    }
    await expect(ctxs[0]!.page.getByText('2 de 5 ideias')).toBeVisible();
  });

  test('3a. o organizador adiciona uma restrição de par', async () => {
    await organizerPage.goto(`/painel/${eventId}`);
    await organizerPage.getByLabel('Primeira pessoa').selectOption({ label: ALICE.name });
    await organizerPage.getByLabel('Segunda pessoa').selectOption({ label: BRUNO.name });
    await organizerPage.getByRole('button', { name: 'Adicionar restrição' }).click();
    await expect(organizerPage.getByRole('list').filter({ hasText: `${ALICE.name}` }).filter({ hasText: BRUNO.name })).toBeVisible();
  });

  test('3b. com menos de 3 participantes o sorteio é recusado na tela e na API', async () => {
    // A second, empty event: the draw must be blocked with 0 participants + the API answers 422.
    await organizerPage.goto('/painel');
    const second = await createEventViaUi(organizerPage, {
      name: 'Evento vazio',
      description: '',
      eventDate,
      giftValue: '',
    });
    await expect(organizerPage.getByText('Faltam participantes')).toBeVisible();
    await expect(organizerPage.getByRole('button', { name: 'Realizar sorteio' })).toBeDisabled();
    const res = await organizerPage.request.post(`/api/events/${second.eventId}/draw`);
    expect(res.status()).toBe(422);
    expect(((await res.json()) as { code: string }).code).toBe('too_few_participants');
  });

  test('3c. organizador entra no próprio evento, o sorteio é confirmado e todos recebem o e-mail sem o nome do sorteado', async () => {
    await organizerPage.goto(`/painel/${eventId}`);
    await organizerPage.getByLabel('Seu nome no evento').fill(ELISA.name);
    await organizerPage.getByLabel('Seu e-mail').fill(ELISA.email);
    await organizerPage.getByLabel('PIN de 4 dígitos').fill(ELISA.pin);
    await organizerPage.getByRole('button', { name: 'Entrar no evento' }).click();
    await expect(organizerPage.getByRole('heading', { name: 'Minha lista de presentes' })).toBeVisible();

    // Elisa continues in her own context with name + PIN, like everyone else.
    const elisa = await np(ELISA);
    players.set(ELISA.name, elisa);
    await loginParticipant(elisa.page, publicToken, ELISA);
    await expect(elisa.page.getByRole('heading', { name: 'Minha lista de presentes' })).toBeVisible();
    for (const w of WISHES[ELISA.name]!) await addWish(elisa.page, { title: w.title, link: w.link, photo: await pngFixture(9) });

    await organizerPage.goto(`/painel/${eventId}`);
    await expect(organizerPage.getByRole('heading', { name: 'Participantes (5)' })).toBeVisible();
    await expect(organizerPage.getByText('Organizador', { exact: true })).toBeVisible();
    await expect(organizerPage.getByRole('button', { name: 'Realizar sorteio' })).toBeEnabled();

    await organizerPage.getByRole('button', { name: 'Realizar sorteio' }).click();
    const dialog = organizerPage.getByRole('dialog', { name: 'Realizar o sorteio?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Você, como organizador, não verá os pares')).toBeVisible();
    await dialog.getByRole('button', { name: 'Sim, sortear agora' }).click();
    await expect(organizerPage.getByText('Sorteio realizado. Todos foram avisados por e-mail.')).toBeVisible();
    await expect(organizerPage.getByText('Os resultados estão travados')).toBeVisible();

    for (const p of EVERYONE) {
      const mails = await waitForMails(harness, p.email, 1);
      expect(mails, `exactly one mail for ${p.name}`).toHaveLength(1);
      const body = `${mails[0]!.subject}\n${mails[0]!.text}\n${mails[0]!.html}`;
      expect(body).toContain(firstName(p));
      expect(body).toContain(`/e/${publicToken}`);
      for (const other of EVERYONE.filter((o) => o !== p)) {
        expect(body.toLowerCase(), `mail to ${p.name} must not mention ${other.name}`).not.toContain(firstName(other).toLowerCase());
      }
    }
  });

  test('4. cada participante entra com nome e PIN e revela o amigo; o sorteio é uma permutação válida', async ({ playwright, baseURL }) => {
    // Fresh contexts: prove name + PIN login works after the draw (landing on "Meu amigo oculto").
    for (const p of EVERYONE) {
      await closePlayer(players.get(p.name)!);
      const fresh = await np(p);
      players.set(p.name, fresh);
      await loginParticipant(fresh.page, publicToken, p);
      await expect(fresh.page.getByRole('heading', { name: 'Meu amigo oculto', level: 1 })).toBeVisible();
    }

    pairs = await collectPairs(EVERYONE);
    expectValidDraw(pairs, EVERYONE);

    // mails never name the drawn friend
    for (const [giver, receiver] of pairs) {
      const person = EVERYONE.find((p) => p.name === giver)!;
      const [mail] = await getMails(harness, person.email);
      const body = `${mail!.subject}\n${mail!.text}\n${mail!.html}`;
      expect(body).not.toContain(receiver);
      expect(body).not.toContain(receiver.split(' ')[0]!);
    }

    for (const person of EVERYONE) {
      const player = players.get(person.name)!;
      const receiverName = pairs.get(person.name)!;
      const receiver = EVERYONE.find((p) => p.name === receiverName)!;
      const response = await player.page.request.get('/api/me/match');
      const match = (await response.json()) as { drawVersion: number; receiver: { name: string } };
      versions.set(person.name, match.drawVersion);
      expect(match.receiver.name).toBe(receiverName);

      // the friend's wishlist and photo are visible
      for (const w of WISHES[receiverName]!) {
        await expect(player.page.getByRole('heading', { name: w.title, level: 3 })).toBeVisible();
      }
      const photoWish = WISHES[receiverName]!.find((w) => w.photo)!;
      const img = player.page.getByRole('img', { name: `Foto de referência: ${photoWish.title}` });
      await expect(img).toBeVisible();
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
      const src = (await img.getAttribute('src'))!;
      const photoRes = await player.page.request.get(src);
      expect(photoRes.status()).toBe(200);
      expect(photoRes.headers()['content-type']).toContain('image/webp');
      expect(photoRes.headers()['cache-control'] ?? '').toContain('private');
      expect(photoRes.headers()['cache-control'] ?? '').not.toMatch(/max-age=[1-9]/);

      // everybody who is not the giver (nor the owner) gets 404 for that same photo URL
      const photoPath = src.split('?')[0]!;
      for (const other of EVERYONE) {
        if (other.name === person.name || other.name === receiver.name) continue;
        const res = await players.get(other.name)!.page.request.get(photoPath);
        expect(res.status(), `${other.name} must not see ${receiver.name}'s photo`).toBe(404);
      }
      // the owner can see their own photo
      expect((await players.get(receiver.name)!.page.request.get(photoPath)).status()).toBe(200);
      // anonymous clients never get it
      const anon = await playwright.request.newContext({ baseURL });
      expect((await anon.get(photoPath)).status()).not.toBe(200);
      await anon.dispose();
    }
  });

  test('4b. o painel do organizador nunca expõe os pares', async () => {
    const fresh = await np({ name: 'org', email: ORG_EMAIL, pin: '0000' });
    const bodies: { url: string; text: string }[] = [];
    fresh.page.on('response', async (res) => {
      if (res.url().includes('/api/') && (res.headers()['content-type'] ?? '').includes('json')) {
        bodies.push({ url: res.url(), text: await res.text().catch(() => '') });
      }
    });
    await fresh.page.goto('/');
    await fresh.page.getByLabel('E-mail').fill(ORG_EMAIL);
    await fresh.page.getByLabel('Senha').fill(PASSWORD);
    await fresh.page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(fresh.page.getByRole('heading', { name: 'Meus eventos' })).toBeVisible();
    await fresh.page.getByRole('link', { name: EVENT_NAME }).click();
    await expect(fresh.page.getByRole('heading', { name: 'Participantes (5)' })).toBeVisible();
    await expect(fresh.page.getByText('Viu o resultado', { exact: true })).toHaveCount(5);

    // network: no assignment data in any API response the panel received
    const panel = bodies.find((b) => new URL(b.url).pathname === `/api/events/${eventId}`);
    expect(panel, 'panel response captured').toBeTruthy();
    const detail = JSON.parse(panel!.text) as { participants: Record<string, unknown>[] };
    for (const part of detail.participants) {
      expect(Object.keys(part).sort()).toEqual(['email', 'id', 'isOrganizer', 'locked', 'name', 'viewedResult', 'wishCount']);
    }
    for (const b of bodies) expect(b.text, b.url).not.toMatch(/giver|receiver|assignment|drawVersion"\s*:\s*\d+,"receiver/i);

    // DOM: no participant row mentions a second participant and no text hints at who drew whom
    const rows = fresh.page.locator('tbody tr');
    await expect(rows).toHaveCount(5);
    for (let i = 0; i < 5; i++) {
      const text = await rows.nth(i).innerText();
      const mentioned = EVERYONE.filter((p) => text.includes(p.name));
      expect(mentioned, `row ${i} mentions: ${text}`).toHaveLength(1);
    }
    const pageText = await fresh.page.locator('main').innerText();
    expect(pageText).not.toMatch(/tirou|sorteado:|amigo oculto de/i);
    // the organizer-only session cannot call the participant match endpoint
    const matchAttempt = await fresh.page.request.get('/api/me/match');
    expect(matchAttempt.status()).toBe(401);
    await closePlayer(fresh);
  });

  test('7. depois do sorteio o cadastro público fecha e a edição de ideias continua valendo', async ({ playwright, baseURL }) => {
    const anon = await np({ name: 'anon', email: 'x@x.test', pin: '0000' });
    await anon.page.goto(`/e/${publicToken}`);
    await expect(anon.page.getByText('O sorteio já foi realizado.')).toBeVisible();
    await expect(anon.page.getByRole('tab', { name: 'Quero participar' })).toHaveCount(0);
    await expect(anon.page.getByRole('tab', { name: 'Já me cadastrei' })).toBeVisible();
    await closePlayer(anon);

    const api = await playwright.request.newContext({ baseURL });
    const late = await api.post(`/api/public/events/${publicToken}/participants`, { data: { name: 'Atrasado Silva', email: 'atrasado@teste.local', pin: '7777' } });
    expect(late.status()).toBe(403);
    expect(((await late.json()) as { code: string }).code).toBe('signup_closed');
    await api.dispose();

    // Carla edits an existing wish and adds another one after the draw; her giver must see both.
    const carla = players.get(CARLA.name)!;
    await carla.page.goto(`/e/${publicToken}/minha-lista`);
    await expect(carla.page.getByText('O sorteio já saiu!')).toBeVisible();
    await carla.page.getByRole('button', { name: 'Editar Planta suculenta' }).click();
    const editForm = carla.page.getByRole('form', { name: 'Editar Planta suculenta' });
    await editForm.getByLabel('O que você gostaria de ganhar?').fill('Planta samambaia');
    await editForm.getByRole('button', { name: 'Salvar ideia' }).click();
    await expect(carla.page.getByRole('heading', { name: 'Planta samambaia', level: 3 })).toBeVisible();
    await addWish(carla.page, { title: 'Cafeteira italiana', link: 'https://loja.example.com/cafeteira' });

    const giverName = [...pairs.entries()].find(([, receiver]) => receiver === CARLA.name)![0];
    const giver = players.get(giverName)!;
    await giver.page.goto(`/e/${publicToken}/meu-amigo`);
    await giver.page.getByRole('button', { name: 'Revelar meu amigo oculto' }).click();
    await expect(giver.page.getByRole('heading', { name: 'Planta samambaia', level: 3 })).toBeVisible();
    await expect(giver.page.getByRole('heading', { name: 'Cafeteira italiana', level: 3 })).toBeVisible();
    await expect(giver.page.getByRole('heading', { name: 'Planta suculenta', level: 3 })).toHaveCount(0);
    // the draw itself is untouched
    expect((await giver.page.request.get('/api/me/match')).status()).toBe(200);
  });

  test('8. remover participante após o sorteio exige novo sorteio, que avisa todos e muda a versão', async () => {
    const filesBefore = await uploadedFiles(harness);
    expect(filesBefore.length).toBeGreaterThan(0);

    await organizerPage.goto(`/painel/${eventId}`);
    await organizerPage.getByRole('button', { name: `Remover ${DIEGO.name}` }).click();
    const dialog = organizerPage.getByRole('dialog', { name: `Remover ${DIEGO.name}?` });
    await expect(dialog.getByText('será invalidado')).toBeVisible();
    await dialog.getByRole('button', { name: 'Remover participante' }).click();

    await expect(organizerPage.getByRole('heading', { name: 'Participantes (4)' })).toBeVisible();
    await expect(organizerPage.getByText('Refazer sorteio', { exact: true }).first()).toBeVisible();
    await expect(organizerPage.getByText('O sorteio anterior foi invalidado')).toBeVisible();
    await expect.poll(async () => (await uploadedFiles(harness)).length).toBeLessThan(filesBefore.length);

    // the previous result is no longer reachable
    for (const person of [ALICE, BRUNO, CARLA, ELISA]) {
      const res = await players.get(person.name)!.page.request.get('/api/me/match');
      expect(res.status(), `${person.name} old match`).toBe(404);
    }
    // Diego is gone: his name + PIN no longer works
    const diego = await players.get(DIEGO.name)!.context.newPage();
    await loginParticipant(diego, publicToken, DIEGO);
    await expect(diego.getByRole('alert').filter({ hasText: 'Dados de acesso incorretos' })).toBeVisible();

    await organizerPage.getByRole('button', { name: 'Refazer sorteio' }).click();
    const redo = organizerPage.getByRole('dialog', { name: 'Refazer o sorteio?' });
    await redo.getByRole('button', { name: 'Sim, refazer' }).click();
    await expect(organizerPage.getByText('Sorteio refeito. Todos foram avisados por e-mail.')).toBeVisible();

    const remaining = [ALICE, BRUNO, CARLA, ELISA];
    for (const p of remaining) {
      const mails = await waitForMails(harness, p.email, 2);
      expect(mails, `${p.name} gets the draw and the re-draw mail`).toHaveLength(2);
      expect(mails[1]!.subject).not.toBe(mails[0]!.subject);
      const body = `${mails[1]!.subject}\n${mails[1]!.text}`.toLowerCase();
      expect(body).toMatch(/refe/); // "refeito"/"refazer"
    }
    expect(await getMails(harness, DIEGO.email), 'removed participant is not mailed again').toHaveLength(1);

    const redrawn = new Map<string, string>();
    for (const p of remaining) redrawn.set(p.name, await revealFriend(players.get(p.name)!));
    expectValidDraw(redrawn, remaining);
    for (const p of remaining) {
      const match = (await (await players.get(p.name)!.page.request.get('/api/me/match')).json()) as { drawVersion: number };
      expect(match.drawVersion, `${p.name} version`).not.toBe(versions.get(p.name));
    }
  });

  test('9. limpeza: 30 dias depois do evento nada é apagado, 31 dias depois o evento e as fotos somem', async ({ page, request }) => {
    const day = (n: number) => new Date(Date.parse(`${eventDate}T12:00:00Z`) + n * 86_400_000).toISOString();

    await setClock(harness, day(30));
    const early = await harness.post('/__test/cleanup');
    expect(((await early.json()) as { eventsDeleted: number }).eventsDeleted).toBe(0);
    expect((await request.get(`/api/public/events/${publicToken}`)).status()).toBe(200);
    expect((await uploadedFiles(harness)).length).toBeGreaterThan(0);

    await advanceClock(harness, 24 * 60 * 60 * 1000);
    const late = await harness.post('/__test/cleanup');
    expect(((await late.json()) as { eventsDeleted: number }).eventsDeleted).toBeGreaterThanOrEqual(1);

    expect((await request.get(`/api/public/events/${publicToken}`)).status()).toBe(404);
    await page.goto(`/e/${publicToken}`);
    await expect(page.getByText('Não encontramos o que você procura')).toBeVisible();
    await expect(page.getByRole('heading', { name: EVENT_NAME })).toHaveCount(0);
    expect(await uploadedFiles(harness)).toEqual([]);
  });
});
