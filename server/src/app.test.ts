import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import { demoBots, seedDemo } from './demo.ts';
import { createSimulatedProvider, type PaymentProvider } from './payments.ts';
import { createNotifier } from './push.ts';
import { runJobs, type Ctx } from './tasks.ts';

const MIN = 60_000;

/** A fresh server with a fake clock and a payment provider that records what it is asked. */
function setup(opts: { bots?: boolean } = {}) {
  const db = openDb(':memory:');
  let clock = Date.UTC(2026, 11, 14, 9, 0);
  const calls: string[] = [];
  const sim = createSimulatedProvider();
  const payments: PaymentProvider = {
    ...sim,
    capture: async (a, amount, fee) => { calls.push(`capture ${amount} fee ${fee}`); },
    void: async () => { calls.push('void'); },
  };
  const codes: string[] = [];
  const ctx: Ctx = { db, now: () => clock, payments, feePct: 10, notify: createNotifier(db, undefined, () => clock), events: {} };
  seedDemo(db, clock);
  if (opts.bots) ctx.events = demoBots(() => ctx, () => 0);
  const app = createApp({ ctx, secret: 'x', uploadsDir: mkdtempSync(join(tmpdir(), 'runner-')), sms: async (_p, c) => { codes.push(c); }, demo: true, adminToken: 'admin' });
  const call = async (method: string, path: string, token?: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  };
  const login = async (name: string) => {
    const { json } = await call('GET', '/auth/demo');
    const acc = json.accounts.find((a: { name: string }) => a.name.startsWith(name));
    return (await call('POST', '/auth/demo', undefined, { userId: acc.id })).json.token as string;
  };
  return { db, ctx, call, login, calls, codes, tick: (ms: number) => { clock += ms; } };
}

const newTask = (now: number, extra: object = {}) => ({
  title: 'Spesa per la nonna', description: 'Supermercato sotto casa, prodotti indicati.', category: 'spesa',
  items: 'Latte, pane, frutta', city: 'Milano', deliveryAddress: 'Via Roma 1, Milano', maxFeeCents: 800, deadline: now + 180 * MIN, ...extra,
});

test('whole flow: publish, offer, accept, pay, receipt, deliver, confirm, reviews', async () => {
  const s = setup();
  const giulia = await s.login('Giulia');
  const paolo = await s.login('Paolo');
  const now = s.ctx.now();

  const pub = await s.call('POST', '/tasks', giulia, newTask(now));
  assert.equal(pub.status, 200, JSON.stringify(pub.json));
  const id = pub.json.task.id;

  // Paolo sees it on the board (Milano), the delivery address hidden.
  const board = await s.call('GET', '/tasks/board', paolo);
  assert.ok(board.json.tasks.some((t: { id: string }) => t.id === id));
  const seen = await s.call('GET', `/tasks/${id}`, paolo);
  assert.equal(seen.json.task.deliveryAddress, null);

  // An offer above the maximum is refused; one below is accepted.
  assert.equal((await s.call('POST', `/tasks/${id}/offers`, paolo, { feeCents: 900, etaAt: now + 60 * MIN })).status, 400);
  const off = await s.call('POST', `/tasks/${id}/offers`, paolo, { feeCents: 600, etaAt: now + 60 * MIN, message: 'Chiamami al 333 1234567' });
  assert.equal(off.status, 200);
  assert.equal(off.json.task.myOffer.message, 'Chiamami al [numero nascosto]');

  const mine = await s.call('GET', `/tasks/${id}`, giulia);
  const offerId = mine.json.task.offers[0].id;
  const acc = await s.call('POST', `/tasks/${id}/accept`, giulia, { offerId, budgetCents: 3000 });
  assert.equal(acc.json.task.status, 'assigned');

  // No start before the payment is authorized.
  assert.equal((await s.call('POST', `/tasks/${id}/start`, paolo)).json.error, 'not_paid');
  await s.call('POST', `/payments/${acc.json.paymentId}/confirm`, giulia);
  const started = await s.call('POST', `/tasks/${id}/start`, paolo);
  assert.equal(started.json.task.status, 'in_progress');
  assert.equal(started.json.task.deliveryAddress, 'Via Roma 1, Milano');

  // Delivery needs the receipt, then a delivery proof.
  assert.equal((await s.call('POST', `/tasks/${id}/deliver`, paolo)).json.error, 'receipt_required');
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');
  const up = await s.call('POST', '/me/uploads', paolo, { image: jpeg });
  await s.call('POST', `/tasks/${id}/proofs`, paolo, { kind: 'receipt', imageId: up.json.id, amountCents: 2150 });
  await s.call('POST', `/tasks/${id}/proofs`, paolo, { kind: 'delivery', imageId: up.json.id });
  const del = await s.call('POST', `/tasks/${id}/deliver`, paolo);
  assert.equal(del.json.task.status, 'delivered');
  assert.equal(del.json.task.money.totalCents, 2750);

  const done = await s.call('POST', `/tasks/${id}/confirm`, giulia);
  assert.equal(done.json.task.status, 'completed');
  assert.deepEqual(s.calls, ['capture 2750 fee 60']);

  // Blind reviews: Paolo's review of Giulia is hidden until Giulia writes hers.
  await s.call('POST', `/tasks/${id}/review`, paolo, { stars: 4, text: 'Gentile' });
  const gid = (await s.call('GET', '/me', giulia)).json.user.id;
  assert.equal((await s.call('GET', `/users/${gid}`, paolo)).json.reviews.length, 0);
  await s.call('POST', `/tasks/${id}/review`, giulia, { stars: 5 });
  assert.equal((await s.call('GET', `/users/${gid}`, paolo)).json.reviews.length, 1);
});

test('instant accept, pickup, shared phone numbers and the notifications they send', async () => {
  const s = setup();
  const giulia = await s.login('Giulia');
  const paolo = await s.login('Paolo');
  const now = s.ctx.now();
  const start = (await s.call('GET', '/notifications', giulia)).json.lastId as number;

  const id = (await s.call('POST', '/tasks', giulia, newTask(now, { instantAccept: true, budgetCents: 2000 }))).json.task.id;
  // Paolo offers the maximum: he takes the task, and Giulia hears it.
  const off = await s.call('POST', `/tasks/${id}/offers`, paolo, { feeCents: 800, etaAt: now + 60 * MIN });
  assert.equal(off.json.task.status, 'assigned');
  let feed = (await s.call('GET', `/notifications?after=${start}`, giulia)).json;
  assert.deepEqual(feed.notifications.map((n: { title: string }) => n.title), ['Un runner ha accettato il tuo task']);

  // Phone numbers: hidden until shared, one way at a time.
  let g = (await s.call('GET', `/tasks/${id}`, giulia)).json.task;
  assert.deepEqual(g.contact, { myPhoneShared: false, otherName: 'Paolo B.', otherPhone: null });
  const shared = await s.call('POST', `/tasks/${id}/contact`, paolo, { share: true });
  assert.equal(shared.json.task.contact.myPhoneShared, true);
  assert.equal(shared.json.task.contact.otherPhone, null, 'Giulia has not shared hers');
  g = (await s.call('GET', `/tasks/${id}`, giulia)).json.task;
  assert.match(g.contact.otherPhone, /^\+39\d+$/);
  // Pickup only while in progress, then Giulia is told.
  assert.equal((await s.call('POST', `/tasks/${id}/pickup`, paolo)).json.error, 'wrong_state');
  const pay = g.payments[0].id;
  await s.call('POST', `/payments/${pay}/confirm`, giulia);
  await s.call('POST', `/tasks/${id}/start`, paolo);
  const picked = await s.call('POST', `/tasks/${id}/pickup`, paolo);
  assert.equal(picked.json.task.pickedUpAt, now);
  assert.equal((await s.call('POST', `/tasks/${id}/pickup`, giulia)).json.error, 'forbidden');

  feed = (await s.call('GET', `/notifications?after=${feed.lastId}`, giulia)).json;
  assert.deepEqual(feed.notifications.map((n: { title: string }) => n.title), ['Numero condiviso', 'Il runner è partito', 'Ritirato']);
  assert.equal(feed.notifications[2].url, `/task/${id}`);

  // The runner steps back: the numbers stop being shared.
  await s.call('POST', `/tasks/${id}/cancel`, paolo);
  g = (await s.call('GET', `/tasks/${id}`, giulia)).json.task;
  assert.equal(g.status, 'open');
  assert.equal(g.contact, null);
  assert.equal(s.db.prepare('SELECT runner_phone_shared AS x FROM tasks WHERE id = ?').get(id)!.x, 0);
});

test('prohibited and age-restricted items cannot be published', async () => {
  const s = setup();
  const giulia = await s.login('Giulia');
  const r = await s.call('POST', '/tasks', giulia, newTask(s.ctx.now(), { title: 'Tabaccheria', items: 'Un pacchetto di sigarette' }));
  assert.equal(r.status, 400);
  assert.equal(r.json.error, 'age_restricted');
});

test('user unreachable: no confirmation, payment captured after 24 hours', async () => {
  const s = setup();
  const giulia = await s.login('Giulia');
  const paolo = await s.login('Paolo');
  const now = s.ctx.now();
  const id = (await s.call('POST', '/tasks', giulia, newTask(now, { category: 'ritiro', items: null }))).json.task.id;
  await s.call('POST', `/tasks/${id}/offers`, paolo, { feeCents: 500, etaAt: now + 60 * MIN });
  const offerId = (await s.call('GET', `/tasks/${id}`, giulia)).json.task.offers[0].id;
  const acc = await s.call('POST', `/tasks/${id}/accept`, giulia, { offerId, budgetCents: 0 });
  await s.call('POST', `/payments/${acc.json.paymentId}/confirm`, giulia);
  await s.call('POST', `/tasks/${id}/start`, paolo);
  await s.call('POST', `/tasks/${id}/proofs`, paolo, { kind: 'wait', note: 'Atteso 15 minuti, citofono senza risposta' });
  await s.call('POST', `/tasks/${id}/deliver`, paolo);
  s.tick(25 * 3600_000);
  await runJobs(s.ctx);
  assert.equal((await s.call('GET', `/tasks/${id}`, giulia)).json.task.status, 'completed');
  assert.deepEqual(s.calls, ['capture 500 fee 50']);
});

test('runner withdraws after acceptance: authorization voided, task open again', async () => {
  const s = setup();
  const giulia = await s.login('Giulia');
  const paolo = await s.login('Paolo');
  const now = s.ctx.now();
  const id = (await s.call('POST', '/tasks', giulia, newTask(now))).json.task.id;
  await s.call('POST', `/tasks/${id}/offers`, paolo, { feeCents: 700, etaAt: now + 60 * MIN });
  const offerId = (await s.call('GET', `/tasks/${id}`, giulia)).json.task.offers[0].id;
  const acc = await s.call('POST', `/tasks/${id}/accept`, giulia, { offerId, budgetCents: 2000 });
  await s.call('POST', `/payments/${acc.json.paymentId}/confirm`, giulia);
  const c = await s.call('POST', `/tasks/${id}/cancel`, paolo);
  assert.equal(c.json.task.status, 'open');
  assert.deepEqual(s.calls, ['void']);
});

test('budget increase approved in chat adds an authorization', async () => {
  const s = setup();
  const giulia = await s.login('Giulia');
  const paolo = await s.login('Paolo');
  const now = s.ctx.now();
  const id = (await s.call('POST', '/tasks', giulia, newTask(now))).json.task.id;
  await s.call('POST', `/tasks/${id}/offers`, paolo, { feeCents: 800, etaAt: now + 60 * MIN });
  const t = (await s.call('GET', `/tasks/${id}`, giulia)).json.task;
  const acc = await s.call('POST', `/tasks/${id}/accept`, giulia, { offerId: t.offers[0].id, budgetCents: 1000 });
  await s.call('POST', `/payments/${acc.json.paymentId}/confirm`, giulia);
  await s.call('POST', `/tasks/${id}/start`, paolo);
  const gid = t.owner.id;
  const req = await s.call('POST', `/tasks/${id}/messages`, paolo, { to: gid, kind: 'budget_request', amountCents: 500, text: 'Il detersivo costa di piÃ¹' });
  const ans = await s.call('POST', `/messages/${req.json.message.id}/answer`, giulia, { approve: true });
  await s.call('POST', `/payments/${ans.json.paymentId}/confirm`, giulia);
  const v = (await s.call('GET', `/tasks/${id}`, giulia)).json.task;
  assert.equal(v.money.budgetCents, 1500);
});

test('demo bots bid, then shop and deliver once paid', async () => {
  const s = setup({ bots: true });
  const giulia = await s.login('Giulia');
  const id = (await s.call('POST', '/tasks', giulia, newTask(s.ctx.now()))).json.task.id;
  const wait = () => new Promise((r) => setTimeout(r, 30));
  await wait();
  const t = (await s.call('GET', `/tasks/${id}`, giulia)).json.task;
  assert.equal(t.offers.length, 2);
  const acc = await s.call('POST', `/tasks/${id}/accept`, giulia, { offerId: t.offers[0].id, budgetCents: 2000 });
  await s.call('POST', `/payments/${acc.json.paymentId}/confirm`, giulia);
  await wait();
  const after = (await s.call('GET', `/tasks/${id}`, giulia)).json.task;
  assert.equal(after.status, 'delivered');
  assert.equal(after.money.receiptCents, 1400);
});

test('dispute suspends the capture until the admin decides', async () => {
  const s = setup();
  const giulia = await s.login('Giulia');
  const paolo = await s.login('Paolo');
  const now = s.ctx.now();
  const id = (await s.call('POST', '/tasks', giulia, newTask(now, { category: 'ritiro', items: null }))).json.task.id;
  await s.call('POST', `/tasks/${id}/offers`, paolo, { feeCents: 500, etaAt: now + 60 * MIN });
  const offerId = (await s.call('GET', `/tasks/${id}`, giulia)).json.task.offers[0].id;
  const acc = await s.call('POST', `/tasks/${id}/accept`, giulia, { offerId, budgetCents: 0 });
  await s.call('POST', `/payments/${acc.json.paymentId}/confirm`, giulia);
  await s.call('POST', `/tasks/${id}/start`, paolo);
  await s.call('POST', `/tasks/${id}/proofs`, paolo, { kind: 'wait', note: 'Nessuno al citofono' });
  await s.call('POST', `/tasks/${id}/deliver`, paolo);
  const d = await s.call('POST', `/tasks/${id}/dispute`, giulia, { reason: 'Ero in casa, nessuno ha suonato.' });
  assert.equal(d.json.task.status, 'disputed');
  s.tick(25 * 3600_000);
  await runJobs(s.ctx);
  assert.deepEqual(s.calls, []);
  await s.call('POST', `/admin/disputes/${id}/resolve`, undefined, { outcome: 'refund' }, { 'X-Admin-Token': 'admin' });
  assert.equal((await s.call('GET', `/tasks/${id}`, giulia)).json.task.status, 'cancelled');
  assert.deepEqual(s.calls, ['void']);
});

