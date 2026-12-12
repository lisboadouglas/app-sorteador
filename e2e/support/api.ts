import { expect, request as pwRequest, type APIRequestContext } from '@playwright/test';
import { linkFrom, dateFromNow, waitForMails } from './harness.js';
import { PASSWORD, type Person } from './ui.js';

export interface ApiEvent {
  eventId: number;
  publicToken: string;
  eventDate: string;
  organizer: { email: string; password: string };
  /** Logged-in organizer API context. */
  org: APIRequestContext;
  participantIds: Record<string, number>;
}

export const FIXTURE_PEOPLE: Person[] = [
  { name: 'Fabio Teles', email: 'fabio@teste.local', pin: '1212' },
  { name: 'Gina Prado', email: 'gina@teste.local', pin: '3434' },
  { name: 'Hugo Neves', email: 'hugo@teste.local', pin: '5656' },
];

/** Fast setup through the public API (the UI flows are covered in the full-flow spec). */
export async function createEventViaApi(
  baseURL: string,
  harness: APIRequestContext,
  opts: { organizerEmail: string; people?: Person[]; draw?: boolean },
): Promise<ApiEvent> {
  const people = opts.people ?? FIXTURE_PEOPLE;
  const org = await pwRequest.newContext({ baseURL });
  const email = opts.organizerEmail;

  expect((await org.post('/api/organizers/register', { data: { email, password: PASSWORD } })).status()).toBe(201);
  const [mail] = await waitForMails(harness, email, 1);
  const token = new URL(linkFrom(mail!), baseURL).searchParams.get('token');
  expect((await org.post('/api/organizers/verify', { data: { token, password: PASSWORD } })).status()).toBe(204);
  expect((await org.post('/api/organizers/login', { data: { email, password: PASSWORD } })).status()).toBe(200);

  const eventDate = await dateFromNow(harness, 20);
  const created = await org.post('/api/events', {
    data: { name: 'Evento API', description: 'criado via API', eventDate, giftValue: 50, signupDeadline: await dateFromNow(harness, 15) },
  });
  expect(created.status()).toBe(201);
  const ev = (await created.json()) as { id: number; publicToken: string };

  const participantIds: Record<string, number> = {};
  for (const p of people) {
    const anon = await pwRequest.newContext({ baseURL });
    const res = await anon.post(`/api/public/events/${ev.publicToken}/participants`, { data: { name: p.name, email: p.email, pin: p.pin } });
    expect(res.status()).toBe(201);
    await anon.dispose();
  }
  const detail = (await (await org.get(`/api/events/${ev.id}`)).json()) as { participants: { id: number; name: string }[] };
  for (const p of detail.participants) participantIds[p.name] = p.id;

  if (opts.draw) expect((await org.post(`/api/events/${ev.id}/draw`)).status()).toBe(200);

  return { eventId: ev.id, publicToken: ev.publicToken, eventDate, organizer: { email, password: PASSWORD }, org, participantIds };
}
