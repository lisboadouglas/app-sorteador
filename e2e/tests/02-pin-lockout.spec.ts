import { expect, test } from '@playwright/test';
import { createEventViaApi, FIXTURE_PEOPLE, type ApiEvent } from '../support/api.js';
import { SUBJECT, advanceClock, getMails, resetHarness, waitForMailsBySubject } from '../support/harness.js';
import { loginParticipant } from '../support/ui.js';

const [FABIO] = FIXTURE_PEOPLE;

test.describe('bloqueio de PIN', () => {
  let ev: ApiEvent;

  test.beforeAll(async ({ playwright, baseURL }) => {
    const harness = await playwright.request.newContext({ baseURL });
    await resetHarness(harness);
    ev = await createEventViaApi(baseURL!, harness, { organizerEmail: 'lock-org@teste.local' });
    await harness.dispose();
  });

  test('5. cinco PINs errados bloqueiam por 15 minutos, o PIN certo também é recusado, e após 16 minutos o login volta', async ({ page, request }) => {
    for (let attempt = 1; attempt <= 4; attempt++) {
      await loginParticipant(page, ev.publicToken, { name: FABIO!.name, pin: '0000' });
      await expect(page.getByRole('alert').filter({ hasText: 'Dados de acesso incorretos' })).toBeVisible();
      await page.getByLabel('PIN de 4 dígitos').fill('');
    }

    // 5th wrong PIN
    await page.getByLabel('PIN de 4 dígitos').fill('0000');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: /bloqueado.*15 minutos/ })).toBeVisible();

    // the CORRECT pin is refused while locked, and the message states the remaining minutes
    await page.getByLabel('PIN de 4 dígitos').fill(FABIO!.pin);
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: /Acesso bloqueado.*Tente novamente em \d+ minutos?/ })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/e/${ev.publicToken}$`));

    // the organizer sees the lock on the panel
    const detail = (await (await ev.org.get(`/api/events/${ev.eventId}`)).json()) as { participants: { name: string; locked: boolean }[] };
    expect(detail.participants.find((p) => p.name === FABIO!.name)!.locked).toBe(true);

    // exactly ONE lock notice, sent in the background, with no PIN, link or draw information
    const [notice] = await waitForMailsBySubject(request, FABIO!.email, SUBJECT.locked, 1);
    const noticeBody = `${notice!.subject}\n${notice!.text}\n${notice!.html}`;
    expect(noticeBody).not.toContain(FABIO!.pin);
    expect(noticeBody).not.toContain(ev.publicToken);
    expect(noticeBody).not.toMatch(/https?:\/\//);
    for (const other of FIXTURE_PEOPLE.filter((p) => p !== FABIO)) expect(noticeBody).not.toContain(other.name.split(' ')[0]!);

    await advanceClock(request, 16 * 60 * 1000);

    await page.getByLabel('PIN de 4 dígitos').fill(FABIO!.pin);
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Minha lista de presentes' })).toBeVisible();
    const lockMails = (await getMails(request, FABIO!.email)).filter((m) => m.subject === SUBJECT.locked);
    expect(lockMails, 'refused attempts while locked must not send more notices').toHaveLength(1);
  });

  test('5b. bloqueios sucessivos escalonam (15 min, 1 h, volta a 15 min após login correto)', async ({ playwright, baseURL, request }) => {
    const harness = request;
    await resetHarness(harness);
    const e = await createEventViaApi(baseURL!, harness, { organizerEmail: 'esc-org@teste.local' });
    const api = await playwright.request.newContext({ baseURL });
    const login = (pin: string) => api.post(`/api/public/events/${e.publicToken}/login`, { data: { name: FABIO!.name, pin } });
    const lockOut = async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 5; i++) statuses.push((await login('0000')).status());
      expect(statuses.slice(0, 4)).toEqual([401, 401, 401, 401]);
      expect(statuses[4], '5th wrong PIN locks').toBe(423);
    };
    const minutes = (n: number) => advanceClock(harness, n * 60 * 1000);

    await lockOut();
    await minutes(16);
    await lockOut(); // second lock: 1 hour
    await minutes(59);
    expect((await login(FABIO!.pin)).status(), 'still locked at 59 min').toBe(423);
    await minutes(2);
    expect((await login(FABIO!.pin)).status(), 'open after 61 min').toBe(200);

    // a correct login resets the escalation: the next lock is 15 minutes again
    await lockOut();
    await minutes(16);
    expect((await login(FABIO!.pin)).status(), 'open after 16 min (back to the 15 min step)').toBe(200);

    const notices = await waitForMailsBySubject(harness, FABIO!.email, SUBJECT.locked, 3);
    expect(notices).toHaveLength(3);
    expect(notices[0]!.text).toContain('15 minutos');
    expect(notices[1]!.text).toContain('1 hora');
    expect(notices[2]!.text).toContain('15 minutos');
    await api.dispose();
  });
});
