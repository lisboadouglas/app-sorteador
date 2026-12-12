import { expect, type APIRequestContext, type Browser, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { linkFrom, waitForMails } from './harness.js';

export const PASSWORD = 'senha-segura-123';

export interface Person {
  name: string;
  email: string;
  pin: string;
}

export interface PlayerSession {
  person: Person;
  context: BrowserContext;
  page: Page;
}

/** Registers an organizer through the UI, verifies via the captured mail link and logs in. */
export async function registerAndLoginOrganizer(page: Page, request: APIRequestContext, email: string): Promise<void> {
  await page.goto('/');
  await page.getByRole('tab', { name: 'Criar conta' }).click();
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(PASSWORD);
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await expect(page.getByText('Enviamos um e-mail de confirmação')).toBeVisible();

  const [mail] = await waitForMails(request, email, 1);
  await page.goto(linkFrom(mail!));
  await page.getByLabel('Senha').fill(PASSWORD);
  await page.getByRole('button', { name: 'Confirmar e-mail' }).click();
  await expect(page.getByText('E-mail confirmado!')).toBeVisible();

  await page.getByRole('link', { name: 'Entrar na minha conta' }).click();
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(PASSWORD);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Meus eventos' })).toBeVisible();
}

export async function createEventViaUi(
  page: Page,
  e: { name: string; description: string; eventDate: string; giftValue: string },
  beforeSubmit?: (page: Page) => Promise<void>,
): Promise<{ eventId: string; publicToken: string }> {
  await page.getByRole('link', { name: 'Novo evento' }).first().click();
  await page.getByLabel('Nome do evento').fill(e.name);
  await page.getByLabel('Descrição (opcional)').fill(e.description);
  await page.getByLabel('Data do evento').fill(e.eventDate);
  await page.getByLabel('Valor sugerido do presente (R$)').fill(e.giftValue);
  await beforeSubmit?.(page);
  await page.getByRole('button', { name: 'Criar evento' }).click();
  await expect(page.getByRole('heading', { name: e.name, level: 1 })).toBeVisible();
  const eventId = new URL(page.url()).pathname.split('/').pop()!;
  const link = await page.getByLabel('Link público do evento').inputValue();
  const publicToken = new URL(link).pathname.split('/').pop()!;
  return { eventId, publicToken };
}

/**
 * Contexts opened from Playwright's per-test `browser` fixture are closed when the test ends. The serial full-flow spec
 * needs players that live across tests, so specs launch their own browser and open contexts from it.
 * Failure screenshots of those contexts are attached by `finishTest`; traces come from the built-in `use.trace` setting.
 */
const open = new Set<PlayerSession>();

export async function newPlayer(
  browser: Browser,
  person: Person,
  options: { baseURL: string; viewport?: { width: number; height: number }; isMobile?: boolean },
): Promise<PlayerSession> {
  const context = await browser.newContext({
    baseURL: options.baseURL,
    locale: 'pt-BR',
    timezoneId: 'UTC',
    ...(options.viewport ? { viewport: options.viewport } : {}),
    ...(options.isMobile ? { isMobile: true, hasTouch: true } : {}),
  });
  const page = await context.newPage();
  const session = { person, context, page };
  open.add(session);
  return session;
}

/** Call from afterEach: on failure attaches a screenshot of every open page. */
export async function finishTest(testInfo: TestInfo): Promise<void> {
  const failed = testInfo.status !== testInfo.expectedStatus;
  if (!failed) return;
  for (const s of open) {
    for (const [n, page] of s.context.pages().entries()) {
      await testInfo.attach(`${s.person.name}-page${n}.png`, { body: await page.screenshot().catch(() => Buffer.alloc(0)), contentType: 'image/png' });
    }
  }
}

export async function closePlayer(s: PlayerSession): Promise<void> {
  open.delete(s);
  await s.context.close();
}

export async function registerParticipant(page: Page, publicToken: string, p: Person): Promise<void> {
  await page.goto(`/e/${publicToken}`);
  await page.getByLabel('Seu nome').fill(p.name);
  await page.getByLabel('E-mail').fill(p.email);
  await page.getByLabel('PIN de 4 dígitos').fill(p.pin);
  await page.getByRole('button', { name: 'Participar' }).click();
  await expect(page.getByRole('heading', { name: 'Minha lista de presentes' })).toBeVisible();
}

export async function loginParticipant(page: Page, publicToken: string, p: { name: string; pin: string }): Promise<void> {
  await page.goto(`/e/${publicToken}`);
  const tab = page.getByRole('tab', { name: 'Já me cadastrei' });
  await tab.click();
  await page.getByLabel('Seu nome').fill(p.name);
  await page.getByLabel('PIN de 4 dígitos').fill(p.pin);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
}

export async function addWish(
  page: Page,
  w: { title: string; link?: string; photo?: { name: string; mimeType: string; buffer: Buffer } },
): Promise<void> {
  const form = page.getByRole('form', { name: 'Nova ideia de presente' });
  await form.getByLabel('O que você gostaria de ganhar?').fill(w.title);
  if (w.link) await form.getByLabel('Link da loja (opcional)').fill(w.link);
  if (w.photo) await form.getByLabel('Foto de referência (opcional)').setInputFiles(w.photo);
  await form.getByRole('button', { name: 'Adicionar ideia' }).click();
  await expect(page.getByRole('heading', { name: w.title, level: 3 })).toBeVisible();
}
