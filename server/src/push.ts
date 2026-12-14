import type { DB } from './db.ts';

/**
 * Push notifications through the Expo Push Service, so people hear about offers, payments and
 * deliveries with the app closed. Sending never blocks a request: errors are logged.
 */

export interface PushMessage {
  to: string;
  title: string;
  body: string;
  /** `url`: the screen the app opens when the notification is tapped. */
  data: { url: string };
  sound: 'default';
  channelId: 'default';
  priority: 'high';
}
export type PushTicket = { status: 'ok'; id?: string } | { status: 'error'; message?: string; details?: { error?: string } };
export type Pusher = (messages: PushMessage[]) => Promise<PushTicket[]>;

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
export const MAX_DEVICES = 10;

export const isPushToken = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 200 && /^Expo(nent)?PushToken\[[^\]]+\]$/.test(v);

/** EXPO_ACCESS_TOKEN only if "enhanced push security" is on in the Expo dashboard. */
export function createPusher(env: NodeJS.ProcessEnv = process.env): Pusher {
  const auth: Record<string, string> = env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` } : {};
  return async (messages) => {
    const res = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...auth },
      body: JSON.stringify(messages),
    });
    const json = (await res.json().catch(() => null)) as { data?: PushTicket[] } | null;
    if (!res.ok || !Array.isArray(json?.data)) throw new Error(`Expo push: HTTP ${res.status}`);
    return json.data;
  };
}

/**
 * A `notify(user, title, body, url)`: kept in the account's notifications (the app reads them while
 * open) and sent as push to every device of the account.
 */
export function createNotifier(db: DB, pusher: Pusher | undefined, now: () => number = Date.now) {
  return (userId: string, title: string, body: string, url: string) => {
    db.prepare('INSERT INTO notifications (user_id, title, body, url, created_at) VALUES (?, ?, ?, ?, ?)').run(userId, title, body, url, now());
    if (!pusher) return;
    const tokens = db.prepare('SELECT token FROM push_tokens WHERE user_id = ?').all(userId) as { token: string }[];
    if (!tokens.length) return;
    const messages: PushMessage[] = tokens.map((t) => ({ to: t.token, title, body, data: { url }, sound: 'default', channelId: 'default', priority: 'high' }));
    pusher(messages)
      .then((tickets) => tickets.forEach((t, i) => {
        if (t.status === 'error' && t.details?.error === 'DeviceNotRegistered') db.prepare('DELETE FROM push_tokens WHERE token = ?').run(messages[i].to);
      }))
      .catch((e: unknown) => console.error('Notifiche push non inviate:', e instanceof Error ? e.message : e));
  };
}
