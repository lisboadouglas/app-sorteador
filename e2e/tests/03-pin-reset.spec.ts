import { expect, test } from '@playwright/test';
import { createEventViaApi, FIXTURE_PEOPLE, type ApiEvent } from '../support/api.js';
import { SUBJECT, getMails, linkFrom, resetHarness, waitForMailsBySubject } from '../support/harness.js';
import { loginParticipant } from '../support/ui.js';

const GINA = FIXTURE_PEOPLE[1]!;

test.describe('redefinição de PIN por e-mail', () => {
  let ev: ApiEvent;

  test.beforeAll(async ({ playwright, baseURL }) => {
    const harness = await playwright.request.newContext({ baseURL });
    await resetHarness(harness);
    ev = await createEventViaApi(baseURL!, harness, { organizerEmail: 'pin-org@teste.local' });
    await harness.dispose();
  });

  test('6. participante bloqueado pede novo PIN por e-mail, o link vale uma vez e o PIN antigo para de funcionar', async ({ page, request }) => {
    // lock the account first: reset must also clear the lock
    for (let i = 0; i < 5; i++) await ev.org.post(`/api/public/events/${ev.publicToken}/login`, { data: { name: GINA.name, pin: '0000' } });

    await page.goto(`/e/${ev.publicToken}`);
    await page.getByRole('tab', { name: 'Já me cadastrei' }).click();
    await page.getByRole('link', { name: 'Esqueci meu PIN' }).click();
    await page.getByLabel('E-mail').fill('desconhecido@teste.local');
    await page.getByRole('button', { name: 'Enviar link' }).click();
    await expect(page.getByText('Se esse e-mail estiver cadastrado no evento')).toBeVisible();

    await page.goto(`/e/${ev.publicToken}/redefinir-pin`);
    await page.getByLabel('E-mail').fill(GINA.email);
    await page.getByRole('button', { name: 'Enviar link' }).click();
    await expect(page.getByText('Se esse e-mail estiver cadastrado no evento')).toBeVisible();

    const [mail] = await waitForMailsBySubject(request, GINA.email, SUBJECT.pinReset, 1);
    expect(await getMails(request, 'desconhecido@teste.local'), 'no mail for an unknown address (no enumeration)').toHaveLength(0);
    expect((await getMails(request, GINA.email)).filter((m) => m.subject === SUBJECT.pinReset), 'exactly one reset mail').toHaveLength(1);
    const link = linkFrom(mail!);
    expect(link).toContain(`/e/${ev.publicToken}/redefinir-pin?token=`);

    await page.goto(link);
    await page.getByLabel('Novo PIN de 4 dígitos').fill('9999');
    await page.getByRole('button', { name: 'Salvar PIN' }).click();
    await expect(page.getByText('PIN alterado.')).toBeVisible();

    // old PIN no longer works, new one does (and the earlier lock is gone)
    await loginParticipant(page, ev.publicToken, { name: GINA.name, pin: GINA.pin });
    await expect(page.getByRole('alert').filter({ hasText: 'Dados de acesso incorretos' })).toBeVisible();
    await page.getByLabel('PIN de 4 dígitos').fill('9999');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Minha lista de presentes' })).toBeVisible();

    // single use: the same link cannot be used again
    await page.goto(link);
    await page.getByLabel('Novo PIN de 4 dígitos').fill('8888');
    await page.getByRole('button', { name: 'Salvar PIN' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByText('PIN alterado.')).toHaveCount(0);
  });
});
