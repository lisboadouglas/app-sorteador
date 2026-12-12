import { api } from './client';
import type { EventDetail, EventSummary, Match, Me, PublicEvent, Wish } from './types';

const enc = encodeURIComponent;

export const organizerApi = {
  register: (b: { email: string; password: string }) => api('/organizers/register', { method: 'POST', body: b }),
  verify: (b: { token: string; password: string }) => api('/organizers/verify', { method: 'POST', body: b }),
  login: (b: { email: string; password: string }) =>
    api<{ organizer: { id: number; email: string } }>('/organizers/login', { method: 'POST', body: b }),
  logout: () => api('/organizers/logout', { method: 'POST' }),
  me: () => api<{ id: number; email: string }>('/organizers/me'),
  forgot: (email: string) => api('/organizers/forgot', { method: 'POST', body: { email } }),
  reset: (b: { token: string; password: string }) => api('/organizers/reset', { method: 'POST', body: b }),
};

export interface EventInput {
  name: string;
  description?: string | null;
  eventDate: string;
  giftValue?: number | null;
  signupDeadline: string;
}

export const eventsApi = {
  list: () => api<EventSummary[]>('/events'),
  get: (id: number | string) => api<EventDetail>(`/events/${id}`),
  create: (b: EventInput) => api<EventSummary>('/events', { method: 'POST', body: b }),
  update: (id: number, b: Partial<EventInput>) => api<EventSummary>(`/events/${id}`, { method: 'PATCH', body: b }),
  remove: (id: number) => api(`/events/${id}`, { method: 'DELETE' }),
  removeParticipant: (id: number, pid: number) => api(`/events/${id}/participants/${pid}`, { method: 'DELETE' }),
  resetPin: (id: number, pid: number) => api(`/events/${id}/participants/${pid}/reset-pin`, { method: 'POST' }),
  participate: (id: number, b: { name: string; email: string; pin: string }) =>
    api(`/events/${id}/participate`, { method: 'POST', body: b }),
  addExclusion: (id: number, b: { aId: number; bId: number }) =>
    api(`/events/${id}/exclusions`, { method: 'POST', body: b }),
  removeExclusion: (id: number, xid: number) => api(`/events/${id}/exclusions/${xid}`, { method: 'DELETE' }),
  draw: (id: number) => api<{ drawnAt: string; drawVersion: number }>(`/events/${id}/draw`, { method: 'POST' }),
  resendDrawEmails: (id: number) =>
    api<{ queued: number }>(`/events/${id}/resend-draw-emails`, { method: 'POST' }),
  redraw: (id: number) => api<{ drawnAt: string; drawVersion: number }>(`/events/${id}/redraw`, { method: 'POST' }),
};

export const publicApi = {
  event: (token: string) => api<PublicEvent>(`/public/events/${enc(token)}`),
  register: (token: string, b: { name: string; email: string; pin: string }) =>
    api(`/public/events/${enc(token)}/participants`, { method: 'POST', body: b }),
  login: (token: string, b: { name: string; pin: string }) =>
    api(`/public/events/${enc(token)}/login`, { method: 'POST', body: b }),
  forgotPin: (token: string, email: string) =>
    api(`/public/events/${enc(token)}/forgot-pin`, { method: 'POST', body: { email } }),
  resetPin: (token: string, b: { token: string; pin: string }) =>
    api(`/public/events/${enc(token)}/reset-pin`, { method: 'POST', body: b }),
};

export const meApi = {
  get: () => api<Me>('/me'),
  logout: () => api('/me/logout', { method: 'POST' }),
  wishes: () => api<Wish[]>('/me/wishes'),
  addWish: (b: { title: string; link?: string | null }) => api<Wish>('/me/wishes', { method: 'POST', body: b }),
  updateWish: (id: number, b: { title?: string; link?: string | null }) =>
    api<Wish>(`/me/wishes/${id}`, { method: 'PATCH', body: b }),
  removeWish: (id: number) => api(`/me/wishes/${id}`, { method: 'DELETE' }),
  uploadPhoto: (id: number, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return api<Wish>(`/me/wishes/${id}/photo`, { method: 'PUT', form });
  },
  removePhoto: (id: number) => api<Wish>(`/me/wishes/${id}/photo`, { method: 'DELETE' }),
  match: () => api<Match>('/me/match'),
};
