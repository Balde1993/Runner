import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import type { ChatThread, CityPlace, Me, NotificationView, Place, MessageView, PublicUser, ReviewView, TaskSummary, TaskView } from '@shared/types';

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** True in a store/EAS build, false in development (Expo Go, dev server). */
const isRelease = typeof __DEV__ !== 'undefined' && !__DEV__;
const DEV_PORT = 3100;

/**
 * EXPO_PUBLIC_API_URL wins if set. Otherwise, in development, the PC that serves the app: Expo Go
 * already knows its address (hostUri), and the API runs there on port 3100.
 */
export function apiUrl(): string {
  const env = process.env.EXPO_PUBLIC_API_URL;
  if (env) return env.replace(/\/+$/, '');
  if (isRelease) throw new ApiError(0, 'network', 'Build senza EXPO_PUBLIC_API_URL.');
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  return `http://${host ?? 'localhost'}:${DEV_PORT}`;
}

/** Full address of a photo the API gives as "/uploads/…". */
export const mediaUrl = (path: string | null) => (path ? apiUrl() + path : null);

const TOKEN_KEY = 'session-token';
export const loadToken = () => SecureStore.getItemAsync(TOKEN_KEY);
export const saveToken = (t: string) => SecureStore.setItemAsync(TOKEN_KEY, t);
export const clearToken = () => SecureStore.deleteItemAsync(TOKEN_KEY);

let token: string | null = null;
export const setSessionToken = (t: string | null) => { token = t; };

async function request<T>(method: string, path: string, body?: unknown, timeoutMs = 15_000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(apiUrl() + path, {
      method,
      signal: ctrl.signal,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'network', isRelease
      ? 'Server non raggiungibile. Controlla la connessione e riprova.'
      : `Server non raggiungibile (${apiUrl()}). Avvia il backend con «npm run server» e controlla che PC e telefono siano sulla stessa rete Wi-Fi.`);
  } finally {
    clearTimeout(timer);
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(res.status, String(data.error ?? 'http_' + res.status), String(data.message ?? 'Errore del server.'));
  return data as T;
}

type Session = { token: string; user: Me; isNew: boolean };
type T = { task: TaskView };

export const api = {
  socialLogin: (provider: 'google' | 'apple', idToken: string, name: string | null) => request<Session>('POST', '/auth/social', { provider, idToken, name }),
  demoAccounts: () => request<{ accounts: { id: string; name: string; runner: boolean; city: string | null }[] }>('GET', '/auth/demo'),
  demoLogin: (userId: string) => request<Session>('POST', '/auth/demo', { userId }),
  logout: () => request<{ ok: true }>('POST', '/auth/logout'),

  me: () => request<{ user: Me }>('GET', '/me'),
  updateMe: (patch: { name?: string; city?: string }) => request<{ user: Me }>('PATCH', '/me', patch),
  deleteMe: () => request<{ ok: true }>('DELETE', '/me'),
  phoneStart: (phone: string) => request<{ ok: true }>('POST', '/me/phone/start', { phone }),
  phoneVerify: (code: string) => request<{ user: Me }>('POST', '/me/phone/verify', { code }),
  becomeRunner: (b: { birthDate: string; paypalEmail: string; acceptTerms: boolean }) => request<{ user: Me }>('POST', '/me/runner', b),
  registerPush: (pushToken: string) => request<{ ok: true }>('POST', '/push/token', { token: pushToken }),
  upload: (imageBase64: string) => request<{ id: string }>('POST', '/me/uploads', { image: imageBase64 }, 60_000),

  board: (category?: string) => request<{ city: string; tasks: TaskSummary[] }>('GET', `/tasks/board${category ? `?category=${encodeURIComponent(category)}` : ''}`),
  myTasks: (as: 'user' | 'runner') => request<{ tasks: TaskSummary[] }>('GET', `/tasks/mine?as=${as}`),
  createTask: (b: Record<string, unknown>) => request<T>('POST', '/tasks', b),
  task: (id: string) => request<T>('GET', `/tasks/${id}`),
  offer: (id: string, b: { feeCents: number; etaAt: number; message?: string }) => request<T>('POST', `/tasks/${id}/offers`, b),
  withdraw: (id: string) => request<T>('DELETE', `/tasks/${id}/offers/mine`),
  accept: (id: string, offerId: number, budgetCents: number) => request<T & { paymentId: number }>('POST', `/tasks/${id}/accept`, { offerId, budgetCents }),
  confirmPayment: (paymentId: number) => request<T>('POST', `/payments/${paymentId}/confirm`, {}),
  start: (id: string) => request<T>('POST', `/tasks/${id}/start`, {}),
  proof: (id: string, b: { kind: 'receipt' | 'delivery' | 'wait'; imageId?: string; amountCents?: number; note?: string }) => request<T>('POST', `/tasks/${id}/proofs`, b),
  deliver: (id: string) => request<T>('POST', `/tasks/${id}/deliver`, {}),
  confirm: (id: string) => request<T>('POST', `/tasks/${id}/confirm`, {}),
  cancel: (id: string) => request<T>('POST', `/tasks/${id}/cancel`, {}),
  dispute: (id: string, reason: string) => request<T>('POST', `/tasks/${id}/dispute`, { reason }),
  review: (id: string, stars: number, text: string) => request<T>('POST', `/tasks/${id}/review`, { stars, text: text || undefined }),

  messages: (taskId: string, withId: string) => request<{ messages: MessageView[]; other: { id: string; name: string }; task: TaskSummary }>('GET', `/tasks/${taskId}/messages?with=${encodeURIComponent(withId)}`),
  send: (taskId: string, b: { to: string; text?: string; imageId?: string; kind?: 'text' | 'budget_request' | 'substitution'; amountCents?: number }) =>
    request<{ message: MessageView }>('POST', `/tasks/${taskId}/messages`, b),
  answer: (messageId: number, approve: boolean) => request<{ paymentId: number | null }>('POST', `/messages/${messageId}/answer`, { approve }),
  chats: () => request<{ threads: ChatThread[] }>('GET', '/chats'),

  user: (id: string) => request<{ user: PublicUser; reviews: ReviewView[] }>('GET', `/users/${id}`),
  reply: (reviewId: number, text: string) => request<{ ok: true }>('POST', `/reviews/${reviewId}/reply`, { text }),
  report: (objectType: 'task' | 'user' | 'message' | 'review', objectId: string, reason: string) => request<{ ok: true }>('POST', '/reports', { objectType, objectId, reason }),

  pickUp: (id: string) => request<T>('POST', `/tasks/${id}/pickup`),
  shareContact: (id: string, share: boolean) => request<T>('POST', `/tasks/${id}/contact`, { share }),
  notifications: (after?: number) => request<{ lastId: number; notifications: NotificationView[] }>('GET', `/notifications${after === undefined ? '' : `?after=${after}`}`),

  cities: (q: string) => request<{ results: CityPlace[] }>('GET', `/places/cities?q=${encodeURIComponent(q)}`),
  places: (q: string, kind: 'address' | 'poi', city: CityPlace) =>
    request<{ results: Place[] }>('GET', `/places/search?kind=${kind}&q=${encodeURIComponent(q)}&city=${encodeURIComponent(city.name)}&lat=${city.lat}&lon=${city.lon}&bbox=${city.bbox.join(',')}`),
};

export const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Qualcosa è andato storto. Riprova.');
