import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono, type Context } from 'hono';
import { ACTIVE_STATUSES } from '../../shared/rules.ts';
import type { ChatThread, NotificationView } from '../../shared/types.ts';
import type { DB, Row } from './db.ts';
import { IdTokenError, type Identity, type VerifyIdToken } from './oidc.ts';
import type { PlacesProvider } from './places.ts';
import { isPushToken, MAX_DEVICES } from './push.ts';
import {
  acceptOffer, addProof, answerRequest, cancelTask, complete, confirmPayment, createTask, deliver, Fail, getTask, makeOffer, openDispute,
  pickUp, replyReview, resolveDispute, sendMessage, sharePhone, startTask, submitReview, withdrawOffer, type Ctx,
} from './tasks.ts';
import { meView, messageView, publicUser, reviewView, roleOf, shortName, summary, taskView, VISIBLE_REVIEW_SQL } from './views.ts';

export const SESSION_TTL_MS = 60 * 24 * 3600_000;
const CODE_TTL_MS = 10 * 60_000;
const RESEND_AFTER_MS = 30_000;
const MAX_ATTEMPTS = 5;
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

/** Sends the phone verification code. */
export type SmsSender = (phone: string, code: string) => Promise<void>;

export interface Deps {
  ctx: Ctx;
  /** Key for hashing verification codes. */
  secret: string;
  /** Folder where photos (receipts, deliveries, chat) are kept. */
  uploadsDir: string;
  verifyIdToken?: VerifyIdToken;
  sms: SmsSender;
  /** Development: demo accounts can sign in without Google or Apple. */
  demo: boolean;
  /** Admin routes (disputes) need this in the X-Admin-Token header. Unset: no admin routes. */
  adminToken?: string;
  /** Autocomplete of towns, addresses and businesses. Unset: the /places routes answer 503. */
  places?: PlacesProvider;
}

type Env = { Variables: { userId: string; tokenHash: string } };

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

async function body(c: Context): Promise<Record<string, unknown>> {
  try {
    const b: unknown = await c.req.json();
    return b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** "333 123 4567" → "+393331234567"; null if not a plausible number. */
export function normPhone(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  let p = v.replace(/[\s./()-]/g, '');
  if (p.startsWith('00')) p = '+' + p.slice(2);
  if (!p.startsWith('+')) p = '+39' + p;
  return /^\+\d{8,15}$/.test(p) ? p : null;
}

const normEmail = (v: unknown) => (typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()) ? v.trim().toLowerCase() : null);

export function createApp({ ctx, secret, uploadsDir, verifyIdToken, sms, demo, adminToken, places }: Deps) {
  const { db } = ctx;
  const app = new Hono<Env>();
  mkdirSync(uploadsDir, { recursive: true });
  const now = () => ctx.now();
  const view = (taskId: string, me: string) => taskView(db, getTask(db, taskId), me, now(), ctx.feePct);
  const userRow = (id: string) => db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Row;

  app.get('/health', (c) => c.json({ ok: true }));

  const newSession = (userId: string) => {
    const token = randomBytes(32).toString('base64url');
    const t = now();
    db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)').run(sha256(token), userId, t, t + SESSION_TTL_MS, t);
    return token;
  };

  // ---------- Sign-in ----------

  /** "Sign in with Google / Apple": the provider's ID token, checked here. Account found by provider id, then email, else created. */
  app.post('/auth/social', async (c) => {
    const b = await body(c);
    const provider = b.provider;
    if (provider !== 'google' && provider !== 'apple') throw new Fail(400, 'invalid_field', 'Provider non supportato.');
    if (typeof b.idToken !== 'string' || b.idToken.length > 8000) throw new Fail(400, 'invalid_field', 'Token mancante.');
    if (!verifyIdToken) throw new Fail(400, 'social_unavailable', 'Accesso con Google o Apple non disponibile.');
    let id: Identity;
    try {
      id = await verifyIdToken(provider, b.idToken);
    } catch (e) {
      if (e instanceof IdTokenError) throw new Fail(401, 'social_invalid', e.message);
      console.error('Verifica token non riuscita:', e instanceof Error ? e.message : e);
      throw new Fail(502, 'social_failed', 'Non riesco a verificare l’accesso adesso. Riprova tra poco.');
    }
    const column = provider === 'google' ? 'google_sub' : 'apple_sub';
    const given = typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 40) : null;
    const name = id.name?.slice(0, 40) ?? given;
    const email = id.emailVerified ? normEmail(id.email) : null;
    let u = db.prepare(`SELECT * FROM users WHERE ${column} = ?`).get(id.sub) as Row | undefined;
    if (!u && email) u = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as Row | undefined;
    let isNew = false;
    if (!u) {
      isNew = true;
      const uid = randomUUID();
      db.prepare(`INSERT INTO users (id, email, display_name, ${column}, created_at) VALUES (?, ?, ?, ?, ?)`).run(uid, email, name, id.sub, now());
      u = userRow(uid);
    } else {
      db.prepare(`UPDATE users SET ${column} = ?, display_name = COALESCE(display_name, ?) WHERE id = ?`).run(id.sub, name, u.id);
    }
    const uid = String(u.id);
    return c.json({ token: newSession(uid), user: meView(userRow(uid)), isNew });
  });

  /** Development only: the demo accounts and a sign-in without Google or Apple. */
  app.get('/auth/demo', (c) => {
    if (!demo) return c.json({ accounts: [] });
    const rows = db.prepare('SELECT * FROM users WHERE demo = 1 AND bot = 0 ORDER BY created_at').all() as Row[];
    return c.json({ accounts: rows.map((r) => ({ id: String(r.id), name: String(r.display_name), runner: r.runner_active === 1, city: r.city })) });
  });
  app.post('/auth/demo', async (c) => {
    if (!demo) throw new Fail(404, 'not_found', 'Indirizzo API inesistente.');
    const b = await body(c);
    const u = typeof b.userId === 'string' ? (db.prepare('SELECT * FROM users WHERE id = ? AND demo = 1 AND bot = 0').get(b.userId) as Row | undefined) : undefined;
    if (!u) throw new Fail(404, 'not_found', 'Account demo inesistente.');
    return c.json({ token: newSession(String(u.id)), user: meView(u), isNew: false });
  });

  // ---------- Everything below needs "Authorization: Bearer <token>" ----------

  const requireUser = async (c: Context<Env>, next: () => Promise<void>) => {
    const m = /^Bearer (\S+)$/.exec(c.req.header('Authorization') ?? '');
    if (!m) throw new Fail(401, 'unauthorized', 'Accedi di nuovo.');
    const th = sha256(m[1]);
    const row = db.prepare('SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?').get(th, now()) as Row | undefined;
    if (!row) throw new Fail(401, 'unauthorized', 'Sessione scaduta: accedi di nuovo.');
    db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(now(), th);
    c.set('userId', String(row.user_id));
    c.set('tokenHash', th);
    await next();
  };
  for (const p of ['/auth/logout', '/me', '/me/*', '/push/*', '/tasks', '/tasks/*', '/payments/*', '/messages/*', '/chats', '/users/*', '/reviews/*', '/reports', '/places/*', '/notifications'] as const) app.use(p, requireUser);

  /**
   * My notifications after `after` (an id), oldest first. The app reads them while open and shows
   * them on the phone when push can't reach it. Without `after`: the latest id only, as a start.
   */
  app.get('/notifications', (c) => {
    const me = c.get('userId');
    const after = Number(c.req.query('after'));
    if (!Number.isInteger(after) || after < 0) {
      const last = db.prepare('SELECT MAX(id) AS id FROM notifications WHERE user_id = ?').get(me) as Row;
      return c.json({ lastId: Number(last.id ?? 0), notifications: [] });
    }
    const rows = db.prepare('SELECT * FROM notifications WHERE user_id = ? AND id > ? ORDER BY id LIMIT 20').all(me, after) as Row[];
    const notifications: NotificationView[] = rows.map((r) => ({ id: Number(r.id), title: String(r.title), body: String(r.body), url: String(r.url), createdAt: Number(r.created_at) }));
    return c.json({ lastId: notifications.at(-1)?.id ?? after, notifications });
  });

  // Autocomplete for the task form: the town first, then addresses or businesses inside it.
  const placesCall = async <T>(c: Context<Env>, fn: (p: PlacesProvider, q: string) => Promise<T[]>) => {
    const q = (c.req.query('q') ?? '').trim().slice(0, 100);
    if (q.length < 2) return c.json({ results: [] });
    if (!places) return c.json({ error: 'places_unavailable', message: 'Ricerca indirizzi non disponibile.' }, 503);
    try {
      return c.json({ results: await fn(places, q) });
    } catch (e) {
      console.error('Ricerca indirizzi non riuscita:', e);
      return c.json({ error: 'places_failed', message: 'Ricerca indirizzi non riuscita: scrivilo a mano o riprova.' }, 502);
    }
  };
  app.get('/places/cities', (c) => placesCall(c, (p, q) => p.cities(q)));
  app.get('/places/search', (c) => {
    const kind = c.req.query('kind') === 'poi' ? 'poi' : 'address';
    const lat = Number(c.req.query('lat')), lon = Number(c.req.query('lon'));
    const bbox = (c.req.query('bbox') ?? '').split(',').map(Number);
    if (bbox.length !== 4 || ![...bbox, lat, lon].every(Number.isFinite)) throw new Fail(400, 'city_required', 'Scegli prima il comune.');
    const city = { name: c.req.query('city') ?? '', province: null, lat, lon, bbox: bbox as [number, number, number, number] };
    return placesCall(c, (p, q) => p.search(q, kind, city));
  });

  app.post('/auth/logout', (c) => {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(c.get('tokenHash'));
    return c.json({ ok: true });
  });

  app.get('/me', (c) => c.json({ user: meView(userRow(c.get('userId'))) }));

  app.patch('/me', async (c) => {
    const b = await body(c);
    const id = c.get('userId');
    for (const [k, v] of Object.entries(b)) {
      const col = k === 'name' ? 'display_name' : k === 'city' ? 'city' : null;
      if (!col) throw new Fail(400, 'unknown_field', `Campo sconosciuto: ${k}.`);
      if (typeof v !== 'string' || v.trim().length < 2 || v.trim().length > 40) throw new Fail(400, 'invalid_field', k === 'name' ? 'Il nome deve avere da 2 a 40 caratteri.' : 'Scrivi la tua città.');
      db.prepare(`UPDATE users SET ${col} = ? WHERE id = ?`).run(v.trim(), id);
    }
    return c.json({ user: meView(userRow(id)) });
  });

  /** Deletes the account. Refused while a task is in progress, so nobody is left with money pending. */
  app.delete('/me', (c) => {
    const id = c.get('userId');
    const active = db.prepare(`SELECT 1 FROM tasks WHERE (owner_id = ? OR runner_id = ?) AND status IN (${ACTIVE_STATUSES.map(() => '?').join(',')}) AND status != 'open'`).get(id, id, ...ACTIVE_STATUSES);
    if (active) throw new Fail(409, 'active_tasks', 'Hai task in corso: concludili prima di eliminare l’account.');
    db.prepare("UPDATE tasks SET status = 'cancelled', cancelled_at = ?, cancelled_by = 'owner' WHERE owner_id = ? AND status = 'open'").run(now(), id);
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    return c.json({ ok: true });
  });

  /** Phone verification (spec: required for everyone). The code goes by SMS; in development it is printed by the server. */
  app.post('/me/phone/start', async (c) => {
    const b = await body(c);
    const phone = normPhone(b.phone);
    if (!phone) throw new Fail(400, 'invalid_phone', 'Scrivi un numero di telefono valido.');
    const id = c.get('userId');
    const prev = db.prepare('SELECT sent_at FROM phone_codes WHERE user_id = ?').get(id) as Row | undefined;
    if (prev && now() - Number(prev.sent_at) < RESEND_AFTER_MS) throw new Fail(409, 'too_soon', 'Aspetta qualche secondo prima di chiedere un nuovo codice.');
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await sms(phone, code);
    db.prepare(`INSERT INTO phone_codes (user_id, phone, code_hash, expires_at, attempts, sent_at) VALUES (?, ?, ?, ?, 0, ?)
      ON CONFLICT(user_id) DO UPDATE SET phone = excluded.phone, code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, sent_at = excluded.sent_at`)
      .run(id, phone, createHmac('sha256', secret).update(`${id}:${code}`).digest('hex'), now() + CODE_TTL_MS, now());
    return c.json({ ok: true });
  });

  app.post('/me/phone/verify', async (c) => {
    const b = await body(c);
    const id = c.get('userId');
    const row = db.prepare('SELECT * FROM phone_codes WHERE user_id = ?').get(id) as Row | undefined;
    if (!row || Number(row.expires_at) < now()) throw new Fail(400, 'code_expired', 'Il codice è scaduto: chiedine uno nuovo.');
    if (Number(row.attempts) >= MAX_ATTEMPTS) throw new Fail(400, 'too_many_attempts', 'Troppi tentativi: chiedi un nuovo codice.');
    const code = typeof b.code === 'string' ? b.code.trim() : '';
    const ok = /^\d{6}$/.test(code) && timingSafeEqual(Buffer.from(createHmac('sha256', secret).update(`${id}:${code}`).digest('hex'), 'hex'), Buffer.from(String(row.code_hash), 'hex'));
    if (!ok) {
      db.prepare('UPDATE phone_codes SET attempts = attempts + 1 WHERE user_id = ?').run(id);
      throw new Fail(400, 'code_invalid', 'Codice sbagliato.');
    }
    db.prepare('UPDATE users SET phone = ?, phone_verified = 1 WHERE id = ?').run(row.phone, id);
    db.prepare('DELETE FROM phone_codes WHERE user_id = ?').run(id);
    return c.json({ user: meView(userRow(id)) });
  });

  /** "Diventa runner": adult, verified phone, PayPal account to be paid, runner terms accepted (spec, Ruoli). */
  app.post('/me/runner', async (c) => {
    const b = await body(c);
    const id = c.get('userId');
    const u = userRow(id);
    if (u.phone_verified !== 1) throw new Fail(403, 'phone_required', 'Verifica prima il tuo numero di telefono.');
    const birth = typeof b.birthDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.birthDate) ? b.birthDate : null;
    if (!birth || Number.isNaN(Date.parse(birth))) throw new Fail(400, 'invalid_field', 'Scrivi la data di nascita come AAAA-MM-GG.');
    const d = new Date(now());
    const adult = `${d.getUTCFullYear() - 18}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    if (birth > adult) throw new Fail(400, 'underage', 'Per fare il runner devi essere maggiorenne.');
    const paypal = normEmail(b.paypalEmail);
    if (!paypal) throw new Fail(400, 'invalid_field', 'Scrivi l’email del tuo conto PayPal.');
    if (b.acceptTerms !== true) throw new Fail(400, 'terms_required', 'Per continuare accetta i termini per i runner.');
    db.prepare('UPDATE users SET birth_date = ?, paypal_email = ?, runner_terms_at = ?, runner_active = 1 WHERE id = ?').run(birth, paypal, now(), id);
    return c.json({ user: meView(userRow(id)) });
  });

  app.post('/push/token', async (c) => {
    const b = await body(c);
    if (!isPushToken(b.token)) throw new Fail(400, 'invalid_field', 'Token di notifica non valido.');
    const id = c.get('userId');
    db.prepare(`INSERT INTO push_tokens (token, user_id, session_hash, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(token) DO UPDATE SET user_id = excluded.user_id, session_hash = excluded.session_hash, updated_at = excluded.updated_at`).run(b.token, id, c.get('tokenHash'), now());
    db.prepare('DELETE FROM push_tokens WHERE user_id = ? AND token NOT IN (SELECT token FROM push_tokens WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?)').run(id, id, MAX_DEVICES);
    return c.json({ ok: true });
  });

  // ---------- Photos ----------

  /** A photo as base64 (JPEG or PNG). Returns its id, used by proofs and chat messages. */
  app.post('/me/uploads', async (c) => {
    const b = await body(c);
    if (typeof b.image !== 'string') throw new Fail(400, 'invalid_field', 'Foto mancante.');
    const buf = Buffer.from(b.image, 'base64');
    if (!buf.length || buf.length > MAX_UPLOAD_BYTES) throw new Fail(400, 'invalid_field', 'La foto è troppo grande (massimo 4 MB).');
    const mime = buf[0] === 0xff && buf[1] === 0xd8 ? 'image/jpeg' : buf[0] === 0x89 && buf[1] === 0x50 ? 'image/png' : null;
    if (!mime) throw new Fail(400, 'invalid_field', 'Formato non supportato: usa una foto JPEG o PNG.');
    const id = randomBytes(16).toString('hex');
    writeFileSync(join(uploadsDir, id), buf);
    db.prepare('INSERT INTO uploads (id, user_id, mime, created_at) VALUES (?, ?, ?, ?)').run(id, c.get('userId'), mime, now());
    return c.json({ id });
  });

  /** Photos are served by their random 128-bit id. */
  app.get('/uploads/:id', (c) => {
    const id = c.req.param('id');
    const row = /^[0-9a-f]{32}$/.test(id) ? (db.prepare('SELECT mime FROM uploads WHERE id = ?').get(id) as Row | undefined) : undefined;
    if (!row || !existsSync(join(uploadsDir, id))) throw new Fail(404, 'not_found', 'Foto inesistente.');
    return c.body(readFileSync(join(uploadsDir, id)), 200, { 'Content-Type': String(row.mime), 'Cache-Control': 'private, max-age=86400' });
  });

  // ---------- Tasks ----------

  /** The runners' board: open tasks of a city, soonest deadline first, mine excluded. */
  app.get('/tasks/board', (c) => {
    const me = c.get('userId');
    const city = c.req.query('city') ?? (userRow(me).city as string | null) ?? '';
    const cat = c.req.query('category');
    const rows = db.prepare(`SELECT * FROM tasks WHERE status = 'open' AND deadline > ? AND owner_id != ? AND LOWER(city) = LOWER(?) ${cat ? 'AND category = ?' : ''} ORDER BY deadline LIMIT 100`)
      .all(now(), me, city.trim(), ...(cat ? [cat] : [])) as Row[];
    return c.json({ city, tasks: rows.map((t) => summary(db, t, me, now())) });
  });

  app.get('/tasks/mine', (c) => {
    const me = c.get('userId');
    const rows = c.req.query('as') === 'runner'
      ? db.prepare(`SELECT * FROM tasks WHERE runner_id = ? OR id IN (SELECT task_id FROM offers WHERE runner_id = ? AND status IN ('active', 'accepted')) ORDER BY created_at DESC LIMIT 200`).all(me, me)
      : db.prepare('SELECT * FROM tasks WHERE owner_id = ? ORDER BY created_at DESC LIMIT 200').all(me);
    return c.json({ tasks: (rows as Row[]).map((t) => summary(db, t, me, now())) });
  });

  app.post('/tasks', async (c) => {
    const me = c.get('userId');
    const id = createTask(ctx, me, (await body(c)) as never);
    return c.json({ task: view(id, me) });
  });

  app.get('/tasks/:id', (c) => {
    const me = c.get('userId');
    const t = getTask(db, c.req.param('id'));
    // Outsiders only see tasks that are still on the board.
    if (roleOf(db, t, me) === 'viewer' && t.status !== 'open') throw new Fail(404, 'not_found', 'Questo task non è più disponibile.');
    return c.json({ task: taskView(db, t, me, now(), ctx.feePct) });
  });

  const act = (path: string, fn: (me: string, taskId: string, b: Record<string, unknown>) => unknown) =>
    app.post(path, async (c) => {
      const me = c.get('userId');
      const taskId = c.req.param('id')!;
      const extra = await fn(me, taskId, await body(c));
      return c.json({ task: view(taskId, me), ...(extra && typeof extra === 'object' ? extra : {}) });
    });

  act('/tasks/:id/offers', async (me, id, b) => { await makeOffer(ctx, me, id, b as never); });
  app.delete('/tasks/:id/offers/mine', (c) => {
    withdrawOffer(ctx, c.get('userId'), c.req.param('id'));
    return c.json({ task: view(c.req.param('id'), c.get('userId')) });
  });
  act('/tasks/:id/accept', async (me, id, b) => ({ paymentId: await acceptOffer(ctx, me, id, Number(b.offerId), b.budgetCents) }));
  act('/tasks/:id/start', (me, id) => startTask(ctx, me, id));
  act('/tasks/:id/pickup', (me, id) => pickUp(ctx, me, id));
  act('/tasks/:id/contact', (me, id, b) => sharePhone(ctx, me, id, b.share));
  act('/tasks/:id/proofs', (me, id, b) => addProof(ctx, me, id, b as never));
  act('/tasks/:id/deliver', (me, id) => deliver(ctx, me, id));
  act('/tasks/:id/confirm', (me, id) => complete(ctx, id, { ownerId: me }));
  act('/tasks/:id/cancel', (me, id) => cancelTask(ctx, me, id));
  act('/tasks/:id/dispute', (me, id, b) => openDispute(ctx, me, id, b.reason));
  act('/tasks/:id/review', (me, id, b) => submitReview(ctx, me, id, b as never));

  app.post('/payments/:id/confirm', async (c) => {
    const me = c.get('userId');
    const id = Number(c.req.param('id'));
    await confirmPayment(ctx, me, id);
    const p = db.prepare('SELECT task_id FROM payments WHERE id = ?').get(id) as Row;
    return c.json({ task: view(String(p.task_id), me) });
  });

  // ---------- Chat ----------

  app.get('/tasks/:id/messages', (c) => {
    const me = c.get('userId');
    const taskId = c.req.param('id');
    const other = c.req.query('with') ?? '';
    const t = getTask(db, taskId);
    if (t.owner_id !== me && t.owner_id !== other) throw new Fail(403, 'forbidden', 'Conversazione non disponibile.');
    const rows = db.prepare('SELECT * FROM messages WHERE task_id = ? AND ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)) ORDER BY id').all(taskId, me, other, other, me) as Row[];
    db.prepare('UPDATE messages SET read_at = ? WHERE task_id = ? AND from_id = ? AND to_id = ? AND read_at IS NULL').run(now(), taskId, other, me);
    return c.json({ messages: rows.map(messageView), other: { id: other, name: shortName((userRow(other)?.display_name as string | null) ?? null) }, task: summary(db, t, me, now()) });
  });

  app.post('/tasks/:id/messages', async (c) => {
    const me = c.get('userId');
    const id = sendMessage(ctx, me, c.req.param('id'), (await body(c)) as { to: unknown });
    return c.json({ message: messageView(db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Row) });
  });

  app.post('/messages/:id/answer', async (c) => {
    const b = await body(c);
    const paymentId = await answerRequest(ctx, c.get('userId'), Number(c.req.param('id')), b.approve === true);
    return c.json({ paymentId });
  });

  /** Every conversation, latest first. */
  app.get('/chats', (c) => {
    const me = c.get('userId');
    const rows = db.prepare(`SELECT m.* FROM messages m JOIN (
        SELECT task_id, CASE WHEN from_id = ? THEN to_id ELSE from_id END AS other, MAX(id) AS last_id
        FROM messages WHERE from_id = ? OR to_id = ? GROUP BY task_id, other
      ) x ON m.id = x.last_id ORDER BY m.id DESC LIMIT 100`).all(me, me, me) as Row[];
    const threads: ChatThread[] = rows.map((m) => {
      const other = m.from_id === me ? String(m.to_id) : String(m.from_id);
      const t = getTask(db, String(m.task_id));
      return {
        taskId: String(t.id), taskTitle: String(t.title),
        other: { id: other, name: shortName((userRow(other)?.display_name as string | null) ?? null) },
        last: messageView(m),
        unread: Number((db.prepare('SELECT COUNT(*) AS n FROM messages WHERE task_id = ? AND from_id = ? AND to_id = ? AND read_at IS NULL').get(t.id, other, me) as Row).n),
      };
    });
    return c.json({ threads });
  });

  // ---------- Profiles, reviews, reports ----------

  app.get('/users/:id', (c) => {
    const id = c.req.param('id');
    if (!userRow(id)) throw new Fail(404, 'not_found', 'Profilo inesistente.');
    const reviews = db.prepare(`SELECT * FROM reviews r WHERE target_id = ? AND ${VISIBLE_REVIEW_SQL} ORDER BY created_at DESC LIMIT 50`).all(id, now()) as Row[];
    return c.json({ user: publicUser(db, id, now()), reviews: reviews.map((r) => reviewView(db, r)) });
  });

  app.post('/reviews/:id/reply', async (c) => {
    replyReview(ctx, c.get('userId'), Number(c.req.param('id')), (await body(c)).text);
    return c.json({ ok: true });
  });

  app.post('/reports', async (c) => {
    const b = await body(c);
    if (!['task', 'user', 'message', 'review'].includes(String(b.objectType)) || typeof b.objectId !== 'string') throw new Fail(400, 'invalid_field', 'Segnalazione non valida.');
    if (typeof b.reason !== 'string' || b.reason.trim().length < 5) throw new Fail(400, 'invalid_field', 'Spiega in poche parole il motivo.');
    db.prepare('INSERT INTO reports (author_id, object_type, object_id, reason, created_at) VALUES (?, ?, ?, ?, ?)').run(c.get('userId'), String(b.objectType), b.objectId, b.reason.trim().slice(0, 1000), now());
    return c.json({ ok: true });
  });

  // ---------- Admin ----------

  /** Decides a dispute: capture | partial (amountCents) | refund. Header X-Admin-Token. */
  app.post('/admin/disputes/:taskId/resolve', async (c) => {
    const given = c.req.header('X-Admin-Token') ?? '';
    if (!adminToken || given.length !== adminToken.length || !timingSafeEqual(Buffer.from(given), Buffer.from(adminToken))) throw new Fail(404, 'not_found', 'Indirizzo API inesistente.');
    const b = await body(c);
    if (!['capture', 'partial', 'refund'].includes(String(b.outcome))) throw new Fail(400, 'invalid_field', 'outcome: capture, partial o refund.');
    await resolveDispute(ctx, c.req.param('taskId'), b.outcome as 'capture', b.amountCents as number | undefined);
    return c.json({ ok: true });
  });

  app.notFound((c) => c.json({ error: 'not_found', message: 'Indirizzo API inesistente.' }, 404));
  app.onError((err, c) => {
    if (err instanceof Fail) return c.json({ error: err.code, message: err.message }, err.status);
    console.error(err);
    return c.json({ error: 'server_error', message: 'Errore del server. Riprova.' }, 500);
  });
  return app;
}
