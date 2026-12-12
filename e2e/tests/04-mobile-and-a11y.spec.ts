import { expect, test, type Page } from '@playwright/test';
import { createEventViaApi, FIXTURE_PEOPLE, type ApiEvent } from '../support/api.js';
import { resetHarness } from '../support/harness.js';
import { collectConsoleErrors, horizontalOverflow, unnamedControls } from '../support/checks.js';
import { pngFixture } from '../support/images.js';
import { PASSWORD, addWish, loginParticipant, registerParticipant } from '../support/ui.js';

const FABIO = FIXTURE_PEOPLE[0]!;
const IRIS = { name: 'Iris Lopes', email: 'iris@teste.local', pin: '2468' };

test.describe('mobile e acessibilidade', () => {
  let ev: ApiEvent;

  test.beforeAll(async ({ playwright, baseURL }) => {
    const harness = await playwright.request.newContext({ baseURL });
    await resetHarness(harness);
    ev = await createEventViaApi(baseURL!, harness, { organizerEmail: 'mobile-org@teste.local' });
    await harness.dispose();
  });

  async function expectNoOverflow(page: Page, label: string) {
    expect(await horizontalOverflow(page), `${label}: horizontal overflow in px`).toBe(0);
  }

  test.describe('10. celular 360x740', () => {
    test.use({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });

    test('telas do participante cabem na largura sem rolagem horizontal', async ({ page }) => {
      await page.goto(`/e/${ev.publicToken}`);
      await expect(page.getByRole('tab', { name: 'Quero participar' })).toBeVisible();
      await expectNoOverflow(page, 'página pública (cadastro)');

      await page.getByRole('tab', { name: 'Já me cadastrei' }).click();
      await expectNoOverflow(page, 'página pública (entrar)');

      await page.goto(`/e/${ev.publicToken}/redefinir-pin`);
      await expectNoOverflow(page, 'esqueci meu PIN');

      await registerParticipant(page, ev.publicToken, IRIS);
      await expectNoOverflow(page, 'minha lista vazia');

      await addWish(page, { title: 'Um nome de presente bastante comprido para testar quebra de linha no celular', link: 'https://loja.example.com/um/caminho/muito/longo/para/o/produto?ref=abcdefghijklmnopqrstuvwxyz0123456789', photo: await pngFixture(3) });
      await addWish(page, { title: 'Segundo item' });
      await expectNoOverflow(page, 'minha lista com fotos');

      await page.getByRole('button', { name: /^Editar Segundo item/ }).click();
      await expectNoOverflow(page, 'editando uma ideia');

      await page.goto(`/e/${ev.publicToken}/meu-amigo`);
      await expect(page.getByText('Sorteio ainda não realizado')).toBeVisible();
      await expectNoOverflow(page, 'meu amigo antes do sorteio');

      expect((await ev.org.post(`/api/events/${ev.eventId}/draw`)).status()).toBe(200);
      await page.reload();
      await page.getByRole('button', { name: 'Revelar meu amigo oculto' }).click();
      await expect(page.locator('.big-name')).toBeVisible();
      await expectNoOverflow(page, 'meu amigo revelado');
    });

    test('painel do organizador cabe na largura sem rolagem horizontal', async ({ page }) => {
      await page.goto('/');
      await page.getByLabel('E-mail').fill(ev.organizer.email);
      await page.getByLabel('Senha').fill(ev.organizer.password);
      await page.getByRole('button', { name: 'Entrar', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Meus eventos' })).toBeVisible();
      await expectNoOverflow(page, 'lista de eventos');
      await page.getByRole('link', { name: 'Evento API' }).click();
      await expect(page.getByRole('heading', { name: /Participantes \(\d+\)/ })).toBeVisible();
      await expectNoOverflow(page, 'painel do evento');
      await page.goto('/painel/novo');
      await expectNoOverflow(page, 'novo evento');
    });
  });

  test('11. telas principais não geram erros de console e todos os campos têm nome acessível', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    const seen: string[] = [];
    const audit = async (label: string) => {
      const unnamed = await unnamedControls(page);
      if (unnamed.length) seen.push(`${label}: ${unnamed.join(' | ')}`);
    };

    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await audit('landing (entrar)');
    await page.getByRole('tab', { name: 'Criar conta' }).click();
    await audit('landing (criar conta)');
    await page.goto('/redefinir-senha');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await audit('redefinir senha');
    await page.goto('/naoexiste');
    await expect(page.getByRole('heading', { name: 'Página não encontrada' })).toBeVisible();
    await audit('404');

    await page.goto(`/e/${ev.publicToken}`);
    await expect(page.getByRole('heading', { name: 'Evento API', level: 1 })).toBeVisible();
    await audit('pública');
    await page.getByRole('tab', { name: 'Já me cadastrei' }).click();
    await audit('pública (entrar)');
    await page.goto(`/e/${ev.publicToken}/redefinir-pin`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await audit('esqueci PIN');
    await page.goto(`/e/${ev.publicToken}/redefinir-pin?token=abc`);
    await expect(page.getByRole('heading', { name: 'Criar novo PIN' })).toBeVisible();
    await audit('novo PIN');

    await loginParticipant(page, ev.publicToken, FABIO);
    // the mobile test already drew the event: the app sends drawn participants to "meu-amigo"
    await expect(page).toHaveURL(new RegExp(`/e/${ev.publicToken}/meu-amigo$`));
    await page.goto(`/e/${ev.publicToken}/minha-lista`);
    await expect(page.getByRole('heading', { name: 'Minha lista de presentes' })).toBeVisible();
    await audit('minha lista');
    await addWish(page, { title: 'Item de auditoria', link: 'https://loja.example.com/a' });
    await page.getByRole('button', { name: 'Editar Item de auditoria' }).click();
    await audit('minha lista (editando)');
    await page.getByRole('button', { name: 'Cancelar' }).click();
    await page.getByRole('button', { name: 'Remover Item de auditoria' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await audit('minha lista (confirmar remoção)');
    await page.getByRole('button', { name: 'Cancelar' }).click();
    await page.goto(`/e/${ev.publicToken}/meu-amigo`);
    await page.getByRole('button', { name: 'Revelar meu amigo oculto' }).click();
    await expect(page.locator('.big-name')).toBeVisible();
    await audit('meu amigo');
    // The friend's photos are loading="lazy": wait until every <img> has finished, otherwise a request still in flight
    // when the session cookie is dropped below is (correctly) answered 401 and logged as a console error.
    await expect
      .poll(() => page.evaluate(() => Array.from(document.images).every((img) => img.complete && img.naturalWidth > 0)))
      .toBe(true);

    await page.context().clearCookies();
    await page.goto('/');
    await page.getByLabel('E-mail').fill(ev.organizer.email);
    await page.getByLabel('Senha').fill(PASSWORD);
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Meus eventos' })).toBeVisible();
    await audit('meus eventos');
    await page.goto('/painel/novo');
    await expect(page.getByRole('heading', { name: 'Novo evento' })).toBeVisible();
    await audit('novo evento');
    await page.goto(`/painel/${ev.eventId}`);
    await expect(page.getByRole('heading', { name: /Participantes \(\d+\)/ })).toBeVisible();
    await audit('painel do evento');

    expect(seen, 'controls without an accessible name').toEqual([]);
    expect(errors, 'console errors').toEqual([]);
  });
});
