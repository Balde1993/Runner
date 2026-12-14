import { randomUUID } from 'node:crypto';
import {
  cancelOutcome, captureAmount, checkContent, CONTACT_STATUSES, contentMessage, DISPUTE_WINDOW_MS, isCategory, MAX_BUDGET_CENTS, MAX_FEE_CENTS, MIN_FEE_CENTS,
  platformFee, redactContacts, REVIEW_WINDOW_MS, type Canceller, type TaskStatus,
} from '../../shared/rules.ts';
import type { ProofKind } from '../../shared/types.ts';
import { tx, type DB, type Row } from './db.ts';
import type { PaymentProvider } from './payments.ts';
import { authorizedBudget, receiptAmount, shortName } from './views.ts';

/**
 * The task lifecycle (spec, "Ciclo di vita del task"): every state change goes through these
 * functions, used by the HTTP routes and by the demo bots alike.
 *
 * The platform never picks a runner, sets a price or penalizes anyone: the user chooses an offer,
 * the runner sets the fee (spec, principi di non-responsabilità).
 */

export class Fail extends Error {
  status: 400 | 401 | 403 | 404 | 409 | 502;
  code: string;
  constructor(status: 400 | 401 | 403 | 404 | 409 | 502, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Hooks fired after a change: the demo bots react to them. */
export interface TaskEvents {
  taskCreated?(taskId: string): void;
  offerMade?(taskId: string, offerId: number): void;
  assigned?(taskId: string): void;
  paymentAuthorized?(taskId: string, paymentId: number): void;
  delivered?(taskId: string): void;
  completed?(taskId: string): void;
  messageSent?(messageId: number): void;
}

export interface Ctx {
  db: DB;
  now: () => number;
  payments: PaymentProvider;
  /** Platform commission on the runner's fee, percent. */
  feePct: number;
  notify: (userId: string, title: string, body: string, url: string) => void;
  events: TaskEvents;
}

const MIN_LEAD_MS = 15 * 60_000;
const MAX_LEAD_MS = 7 * 24 * 3600_000;

const str = (v: unknown, field: string, min: number, max: number, required = true): string | null => {
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) {
    if (required) throw new Fail(400, 'invalid_field', `Compila il campo «${field}».`);
    return null;
  }
  if (typeof v !== 'string' || v.trim().length < min || v.trim().length > max)
    throw new Fail(400, 'invalid_field', `«${field}» deve avere da ${min} a ${max} caratteri.`);
  return v.trim();
};
const int = (v: unknown, field: string, min: number, max: number): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new Fail(400, 'invalid_field', `Valore non valido per «${field}».`);
  return v;
};

export function getTask(db: DB, id: string): Row {
  const t = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Row | undefined;
  if (!t) throw new Fail(404, 'not_found', 'Task inesistente.');
  return t;
}
const getUser = (db: DB, id: string) => db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Row;
const status = (t: Row) => t.status as TaskStatus;
const title = (t: Row) => `«${String(t.title)}»`;
const url = (t: Row) => `/task/${String(t.id)}`;

function requirePhone(u: Row) {
  if (u.phone_verified !== 1) throw new Fail(403, 'phone_required', 'Verifica prima il tuo numero di telefono nel profilo.');
}

// ---------- Publication ----------

export interface NewTask {
  title: unknown; description: unknown; category: unknown; items?: unknown; city: unknown;
  pickupAddress?: unknown; deliveryAddress: unknown; maxFeeCents: unknown; deadline: unknown;
  instantAccept?: unknown; budgetCents?: unknown;
}

export function createTask(ctx: Ctx, ownerId: string, b: NewTask): string {
  const { db } = ctx;
  const now = ctx.now();
  requirePhone(getUser(db, ownerId));
  const t = {
    title: str(b.title, 'Titolo', 3, 80)!,
    description: str(b.description, 'Descrizione', 5, 1000)!,
    items: str(b.items, 'Lista prodotti', 2, 1000, false),
    city: str(b.city, 'Città', 2, 60)!,
    pickup: str(b.pickupAddress, 'Dove andare', 3, 200, false),
    delivery: str(b.deliveryAddress, 'Indirizzo di consegna', 5, 200)!,
  };
  if (!isCategory(b.category)) throw new Fail(400, 'invalid_field', 'Scegli una categoria.');
  const maxFee = int(b.maxFeeCents, 'Compenso massimo', MIN_FEE_CENTS, MAX_FEE_CENTS);
  const deadline = int(b.deadline, 'Scadenza', now + MIN_LEAD_MS, now + MAX_LEAD_MS);
  const instant = b.instantAccept === true;
  const budget = instant ? int(b.budgetCents ?? 0, 'Budget prodotti', 0, MAX_BUDGET_CENTS) : null;
  const check = checkContent(t.title, t.description, t.items);
  if (!check.ok) throw new Fail(400, check.reason, contentMessage(check));

  const id = randomUUID();
  db.prepare(`INSERT INTO tasks (id, owner_id, title, description, category, items, city, pickup_address, delivery_address,
    max_fee_cents, instant_accept, budget_cents, deadline, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`)
    .run(id, ownerId, t.title, t.description, b.category, t.items, t.city, t.pickup, t.delivery, maxFee, instant ? 1 : 0, budget, deadline, now);
  ctx.events.taskCreated?.(id);
  return id;
}

// ---------- Offers ----------

export async function makeOffer(ctx: Ctx, runnerId: string, taskId: string, b: { feeCents: unknown; etaAt: unknown; message?: unknown }): Promise<number> {
  const { db } = ctx;
  const now = ctx.now();
  const t = getTask(db, taskId);
  const u = getUser(db, runnerId);
  if (u.runner_active !== 1) throw new Fail(403, 'not_runner', 'Attiva il profilo runner per candidarti.');
  requirePhone(u);
  if (t.owner_id === runnerId) throw new Fail(400, 'own_task', 'Non puoi candidarti a un tuo task.');
  if (status(t) !== 'open' || Number(t.deadline) <= now) throw new Fail(409, 'not_open', 'Il task non accetta più offerte.');
  const fee = int(b.feeCents, 'Compenso', MIN_FEE_CENTS, Number(t.max_fee_cents));
  const eta = int(b.etaAt, 'Orario di consegna', now, Number(t.deadline));
  const message = str(b.message, 'Messaggio', 1, 300, false);
  const msg = message ? redactContacts(message) : null;

  // "Accetta subito": the first offer at the maximum fee takes the task (spec, Offerte).
  const takes = t.instant_accept === 1 && fee === Number(t.max_fee_cents);
  const name = shortName(u.display_name as string | null);
  const existing = db.prepare('SELECT id FROM offers WHERE task_id = ? AND runner_id = ?').get(taskId, runnerId) as Row | undefined;
  let offerId: number;
  if (existing) {
    offerId = Number(existing.id);
    db.prepare("UPDATE offers SET fee_cents = ?, eta_at = ?, message = ?, status = 'active', updated_at = ? WHERE id = ?").run(fee, eta, msg, now, offerId);
  } else {
    offerId = Number(db.prepare("INSERT INTO offers (task_id, runner_id, fee_cents, eta_at, message, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)")
      .run(taskId, runnerId, fee, eta, msg, now, now).lastInsertRowid);
    if (!takes) ctx.notify(String(t.owner_id), 'Nuova offerta', `${name} si è candidato per ${title(t)}.`, url(t));
  }
  ctx.events.offerMade?.(taskId, offerId);
  if (takes) {
    await acceptOffer(ctx, String(t.owner_id), taskId, offerId, Number(t.budget_cents ?? 0));
    ctx.notify(String(t.owner_id), 'Un runner ha accettato il tuo task', `${name} ha accettato ${title(t)}. Autorizza il pagamento per farlo partire.`, url(t));
  }
  return offerId;
}

export function withdrawOffer(ctx: Ctx, runnerId: string, taskId: string) {
  const t = getTask(ctx.db, taskId);
  if (status(t) !== 'open') throw new Fail(409, 'not_open', 'Dopo l’accettazione usa «Annulla» dal task.');
  const r = ctx.db.prepare("UPDATE offers SET status = 'withdrawn', updated_at = ? WHERE task_id = ? AND runner_id = ? AND status = 'active'").run(ctx.now(), taskId, runnerId);
  if (!r.changes) throw new Fail(404, 'no_offer', 'Non hai offerte attive su questo task.');
}

/**
 * The user accepts one offer and chooses the products budget: fee + budget are authorized (the
 * payment waits for the user's approval), the other offers are closed.
 */
export async function acceptOffer(ctx: Ctx, ownerId: string, taskId: string, offerId: number, budgetCents: unknown): Promise<number> {
  const { db } = ctx;
  const now = ctx.now();
  const t = getTask(db, taskId);
  if (t.owner_id !== ownerId) throw new Fail(403, 'forbidden', 'Solo chi ha pubblicato il task può accettare un’offerta.');
  if (status(t) !== 'open') throw new Fail(409, 'not_open', 'Hai già accettato un’offerta per questo task.');
  const o = db.prepare("SELECT * FROM offers WHERE id = ? AND task_id = ? AND status = 'active'").get(offerId, taskId) as Row | undefined;
  if (!o) throw new Fail(404, 'no_offer', 'Offerta non più disponibile.');
  const budget = int(budgetCents, 'Budget prodotti', 0, MAX_BUDGET_CENTS);
  const fee = Number(o.fee_cents);
  const runner = getUser(db, String(o.runner_id));

  const order = await ctx.payments.createAuthorization({ taskId, amountCents: budget + fee, payeeEmail: (runner.paypal_email as string | null) ?? null, description: `Runner: ${String(t.title)}` });
  const paymentId = tx(db, () => {
    // Checked again inside the transaction: two acceptances at once must not both pass.
    if (status(getTask(db, taskId)) !== 'open') throw new Fail(409, 'not_open', 'Hai già accettato un’offerta per questo task.');
    db.prepare("UPDATE tasks SET status = 'assigned', accepted_offer_id = ?, runner_id = ?, budget_cents = ? WHERE id = ?").run(offerId, o.runner_id, budget, taskId);
    db.prepare("UPDATE offers SET status = 'accepted', updated_at = ? WHERE id = ?").run(now, offerId);
    db.prepare("UPDATE offers SET status = 'closed', updated_at = ? WHERE task_id = ? AND id != ? AND status = 'active'").run(now, taskId, offerId);
    return Number(db.prepare(`INSERT INTO payments (task_id, kind, provider, provider_order_id, approve_url, status, fee_cents, budget_cents, amount_cents, platform_fee_cents, created_at, updated_at)
      VALUES (?, 'main', ?, ?, ?, 'pending_approval', ?, ?, ?, ?, ?, ?)`)
      .run(taskId, ctx.payments.name, order.orderId, order.approveUrl, fee, budget, budget + fee, platformFee(fee, ctx.feePct), now, now).lastInsertRowid);
  });
  ctx.notify(String(o.runner_id), 'Offerta accettata', `Hai ottenuto ${title(t)}. Attendi il pagamento dell’utente prima di partire.`, url(t));
  for (const r of db.prepare("SELECT runner_id FROM offers WHERE task_id = ? AND status = 'closed'").all(taskId) as Row[])
    ctx.notify(String(r.runner_id), 'Task assegnato a un altro runner', `${title(t)} è stato assegnato.`, url(t));
  ctx.events.assigned?.(taskId);
  return paymentId;
}

// ---------- Payments ----------

/** The user approved a payment (in the app for the simulated provider, on PayPal's page otherwise). */
export async function confirmPayment(ctx: Ctx, ownerId: string, paymentId: number) {
  const { db } = ctx;
  const p = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId) as Row | undefined;
  if (!p) throw new Fail(404, 'not_found', 'Pagamento inesistente.');
  const t = getTask(db, String(p.task_id));
  if (t.owner_id !== ownerId) throw new Fail(403, 'forbidden', 'Non puoi autorizzare questo pagamento.');
  if (p.status !== 'pending_approval') return;
  if (!['assigned', 'in_progress'].includes(status(t))) throw new Fail(409, 'wrong_state', 'Il task non attende più questo pagamento.');
  let authId: string;
  try {
    authId = await ctx.payments.confirmAuthorization(String(p.provider_order_id));
  } catch (e) {
    console.error('Autorizzazione non riuscita:', e instanceof Error ? e.message : e);
    throw new Fail(502, 'payment_failed', 'Il pagamento non è stato autorizzato. Se hai già approvato su PayPal, riprova tra poco.');
  }
  db.prepare("UPDATE payments SET status = 'authorized', provider_auth_id = ?, updated_at = ? WHERE id = ?").run(authId, ctx.now(), paymentId);
  if (p.kind === 'main') ctx.notify(String(t.runner_id), 'Pagamento autorizzato', `Puoi partire per ${title(t)}: i soldi per la spesa sono garantiti.`, url(t));
  else ctx.notify(String(t.runner_id), 'Budget aumentato', `Il budget prodotti di ${title(t)} è stato aumentato.`, url(t));
  ctx.events.paymentAuthorized?.(String(t.id), paymentId);
}

/**
 * Captures what is due and releases the rest, across the task's authorizations (main first).
 * `amount`: what to charge in total; the platform's commission rides on the main capture.
 */
async function settle(ctx: Ctx, t: Row, amount: number, commission: number) {
  const { db } = ctx;
  let left = amount;
  for (const p of db.prepare("SELECT * FROM payments WHERE task_id = ? AND status IN ('authorized', 'pending_approval') ORDER BY id").all(String(t.id)) as Row[]) {
    const now = ctx.now();
    if (p.status === 'pending_approval') {
      db.prepare("UPDATE payments SET status = 'voided', updated_at = ? WHERE id = ?").run(now, p.id);
      continue;
    }
    const take = Math.min(left, Number(p.amount_cents));
    if (take > 0) {
      await ctx.payments.capture(String(p.provider_auth_id), take, p.kind === 'main' ? commission : 0);
      db.prepare("UPDATE payments SET status = 'captured', captured_cents = ?, updated_at = ? WHERE id = ?").run(take, now, p.id);
      left -= take;
    } else {
      await ctx.payments.void(String(p.provider_auth_id));
      db.prepare("UPDATE payments SET status = 'voided', updated_at = ? WHERE id = ?").run(now, p.id);
    }
  }
}

const feeOf = (db: DB, t: Row) => Number((db.prepare('SELECT fee_cents FROM offers WHERE id = ?').get(Number(t.accepted_offer_id)) as Row).fee_cents);
const mainAuthorized = (db: DB, taskId: string) =>
  !!db.prepare("SELECT 1 FROM payments WHERE task_id = ? AND kind = 'main' AND status = 'authorized'").get(taskId);

// ---------- Execution ----------

export function startTask(ctx: Ctx, runnerId: string, taskId: string) {
  const t = getTask(ctx.db, taskId);
  if (t.runner_id !== runnerId) throw new Fail(403, 'forbidden', 'Non sei il runner di questo task.');
  if (status(t) !== 'assigned') throw new Fail(409, 'wrong_state', 'Il task non è in attesa di partenza.');
  if (!mainAuthorized(ctx.db, taskId)) throw new Fail(409, 'not_paid', 'Aspetta che l’utente autorizzi il pagamento.');
  ctx.db.prepare("UPDATE tasks SET status = 'in_progress', started_at = ? WHERE id = ?").run(ctx.now(), taskId);
  ctx.notify(String(t.owner_id), 'Il runner è partito', `${shortName(getUser(ctx.db, runnerId).display_name as string | null)} sta andando a fare ${title(t)}.`, url(t));
}

/** The runner has the goods (bought or collected) and is on the way to the delivery address. */
export function pickUp(ctx: Ctx, runnerId: string, taskId: string) {
  const t = getTask(ctx.db, taskId);
  if (t.runner_id !== runnerId) throw new Fail(403, 'forbidden', 'Non sei il runner di questo task.');
  if (status(t) !== 'in_progress') throw new Fail(409, 'wrong_state', 'Puoi segnare il ritiro solo con il task in corso.');
  if (t.picked_up_at !== null) return;
  ctx.db.prepare('UPDATE tasks SET picked_up_at = ? WHERE id = ?').run(ctx.now(), taskId);
  ctx.notify(String(t.owner_id), 'Ritirato', `${shortName(getUser(ctx.db, runnerId).display_name as string | null)} ha ritirato ${title(t)} e sta arrivando.`, url(t));
}

/**
 * The user or the chosen runner shares their phone number with the other party (or stops). Only
 * after acceptance and until the task closes: before, contacts are hidden (spec, Chat).
 */
export function sharePhone(ctx: Ctx, userId: string, taskId: string, share: unknown) {
  const t = getTask(ctx.db, taskId);
  const col = t.owner_id === userId ? 'owner_phone_shared' : t.runner_id === userId ? 'runner_phone_shared' : null;
  if (!col) throw new Fail(403, 'forbidden', 'Puoi condividere il numero solo sui tuoi task.');
  if (!CONTACT_STATUSES.includes(status(t))) throw new Fail(409, 'wrong_state', 'Il numero si condivide dopo l’accettazione e fino alla chiusura del task.');
  if (typeof share !== 'boolean') throw new Fail(400, 'invalid_field', 'Valore non valido.');
  const u = getUser(ctx.db, userId);
  if (share) requirePhone(u);
  if ((t[col] === 1) === share) return;
  ctx.db.prepare(`UPDATE tasks SET ${col} = ? WHERE id = ?`).run(share ? 1 : 0, taskId);
  if (share) {
    const other = String(col === 'owner_phone_shared' ? t.runner_id : t.owner_id);
    ctx.notify(other, 'Numero condiviso', `${shortName(u.display_name as string | null)} ti ha dato il suo numero per ${title(t)}: puoi chiamarlo dal task.`, url(t));
  }
}

export function addProof(ctx: Ctx, runnerId: string, taskId: string, b: { kind: unknown; imageId?: unknown; amountCents?: unknown; note?: unknown }, opts: { allowNoImage?: boolean } = {}) {
  const { db } = ctx;
  const t = getTask(db, taskId);
  if (t.runner_id !== runnerId) throw new Fail(403, 'forbidden', 'Non sei il runner di questo task.');
  if (status(t) !== 'in_progress') throw new Fail(409, 'wrong_state', 'Puoi caricare le prove solo con il task in corso.');
  const kind = b.kind as ProofKind;
  if (!['receipt', 'delivery', 'wait'].includes(kind)) throw new Fail(400, 'invalid_field', 'Tipo di prova non valido.');
  let image: string | null = null;
  if (typeof b.imageId === 'string') {
    const up = db.prepare('SELECT id FROM uploads WHERE id = ? AND user_id = ?').get(b.imageId, runnerId) as Row | undefined;
    if (!up) throw new Fail(400, 'invalid_field', 'Foto non trovata: caricala di nuovo.');
    image = b.imageId;
  } else if (!opts.allowNoImage && kind !== 'wait') {
    throw new Fail(400, 'invalid_field', kind === 'receipt' ? 'Fotografa lo scontrino.' : 'Fotografa la consegna.');
  }
  const amount = kind === 'receipt' ? int(b.amountCents, 'Importo dello scontrino', 0, MAX_BUDGET_CENTS * 2) : null;
  const note = str(b.note, 'Nota', 1, 300, kind === 'wait');
  db.prepare('INSERT INTO proofs (task_id, kind, image_id, amount_cents, note, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(taskId, kind, image, amount, note, ctx.now());
}

/** The runner marks the task delivered: needs the receipt (if there was a budget) and a delivery or wait proof. */
export function deliver(ctx: Ctx, runnerId: string, taskId: string) {
  const { db } = ctx;
  const t = getTask(db, taskId);
  if (t.runner_id !== runnerId) throw new Fail(403, 'forbidden', 'Non sei il runner di questo task.');
  if (status(t) !== 'in_progress') throw new Fail(409, 'wrong_state', 'Il task non è in corso.');
  const has = (k: ProofKind) => !!db.prepare('SELECT 1 FROM proofs WHERE task_id = ? AND kind = ?').get(taskId, k);
  if (authorizedBudget(db, taskId) > 0 && !has('receipt')) throw new Fail(409, 'receipt_required', 'Carica prima la foto dello scontrino e l’importo.');
  if (!has('delivery') && !has('wait')) throw new Fail(409, 'delivery_required', 'Carica la foto della consegna, oppure registra l’attesa se l’utente non è reperibile.');
  db.prepare("UPDATE tasks SET status = 'delivered', delivered_at = ?, picked_up_at = COALESCE(picked_up_at, ?) WHERE id = ?").run(ctx.now(), ctx.now(), taskId);
  ctx.notify(String(t.owner_id), 'Consegnato', `${title(t)} è stato consegnato. Conferma, oppure il pagamento partirà da solo tra 24 ore.`, url(t));
  ctx.events.delivered?.(taskId);
}

/** Capture of receipt + fee: by the user's confirmation, or automatically after 24 hours. */
export async function complete(ctx: Ctx, taskId: string, by: { ownerId: string } | 'auto' | 'dispute') {
  const { db } = ctx;
  const t = getTask(db, taskId);
  if (by !== 'auto' && by !== 'dispute' && t.owner_id !== by.ownerId) throw new Fail(403, 'forbidden', 'Solo chi ha pubblicato il task può confermare la consegna.');
  if (status(t) !== (by === 'dispute' ? 'disputed' : 'delivered')) throw new Fail(409, 'wrong_state', 'Il task non è in attesa di conferma.');
  const fee = feeOf(db, t);
  const { total } = captureAmount({ receiptCents: receiptAmount(db, taskId), budgetCents: authorizedBudget(db, taskId), feeCents: fee });
  await settle(ctx, t, total, platformFee(fee, ctx.feePct));
  db.prepare("UPDATE tasks SET status = 'completed', completed_at = ? WHERE id = ?").run(ctx.now(), taskId);
  ctx.notify(String(t.runner_id), 'Pagamento inviato', `${title(t)} è completato: il pagamento è partito.`, url(t));
  if (by === 'auto') ctx.notify(String(t.owner_id), 'Task completato', `${title(t)}: pagamento eseguito automaticamente dopo 24 ore.`, url(t));
  ctx.events.completed?.(taskId);
}

export async function cancelTask(ctx: Ctx, userId: string, taskId: string) {
  const { db } = ctx;
  const t = getTask(db, taskId);
  const by: Canceller | null = t.owner_id === userId ? 'owner' : t.runner_id === userId ? 'runner' : null;
  if (!by) throw new Fail(403, 'forbidden', 'Non puoi annullare questo task.');
  const out = cancelOutcome(status(t), by, receiptAmount(db, taskId) !== null);
  if (!out) throw new Fail(409, 'cannot_cancel', by === 'runner' ? 'Dopo l’acquisto non puoi più annullare: consegna o apri una contestazione.' : 'In questo stato non puoi annullare: apri una contestazione.');
  const now = ctx.now();
  if (t.accepted_offer_id !== null) {
    const fee = feeOf(db, t);
    const amount = out.charge === 'none' ? 0 : out.charge === 'fee' ? fee
      : captureAmount({ receiptCents: receiptAmount(db, taskId), budgetCents: authorizedBudget(db, taskId), feeCents: fee }).total;
    await settle(ctx, t, amount, amount > 0 ? platformFee(fee, ctx.feePct) : 0);
  }
  if (out.next === 'open') {
    // The runner steps back: the task returns to the offers, the other candidates are active again.
    tx(db, () => {
      db.prepare("UPDATE offers SET status = 'withdrawn', updated_at = ? WHERE id = ?").run(now, t.accepted_offer_id);
      db.prepare("UPDATE offers SET status = 'active', updated_at = ? WHERE task_id = ? AND status = 'closed'").run(now, taskId);
      db.prepare("UPDATE tasks SET status = 'open', runner_id = NULL, accepted_offer_id = NULL, started_at = NULL, picked_up_at = NULL, owner_phone_shared = 0, runner_phone_shared = 0 WHERE id = ?").run(taskId);
      db.prepare('DELETE FROM proofs WHERE task_id = ?').run(taskId);
    });
    ctx.notify(String(t.owner_id), 'Il runner si è ritirato', `${title(t)} è di nuovo aperto alle offerte. Nessun addebito.`, url(t));
  } else {
    tx(db, () => {
      db.prepare("UPDATE tasks SET status = 'cancelled', cancelled_at = ?, cancelled_by = ? WHERE id = ?").run(now, by, taskId);
      db.prepare("UPDATE offers SET status = 'closed', updated_at = ? WHERE task_id = ? AND status = 'active'").run(now, taskId);
    });
    if (t.runner_id) ctx.notify(String(t.runner_id), 'Task annullato', `L’utente ha annullato ${title(t)}.`, url(t));
  }
}

export function openDispute(ctx: Ctx, userId: string, taskId: string, reason: unknown) {
  const { db } = ctx;
  const t = getTask(db, taskId);
  if (t.owner_id !== userId && t.runner_id !== userId) throw new Fail(403, 'forbidden', 'Non fai parte di questo task.');
  if (status(t) !== 'delivered' || ctx.now() - Number(t.delivered_at) > DISPUTE_WINDOW_MS)
    throw new Fail(409, 'wrong_state', 'Puoi aprire una contestazione solo entro 24 ore dalla consegna.');
  const r = str(reason, 'Motivo', 10, 1000)!;
  tx(db, () => {
    db.prepare("INSERT INTO disputes (task_id, opened_by, reason, status, created_at) VALUES (?, ?, ?, 'open', ?)").run(taskId, userId, r, ctx.now());
    db.prepare("UPDATE tasks SET status = 'disputed' WHERE id = ?").run(taskId);
  });
  const other = t.owner_id === userId ? String(t.runner_id) : String(t.owner_id);
  ctx.notify(other, 'Contestazione aperta', `Su ${title(t)} è stata aperta una contestazione: il pagamento è sospeso. Aggiungi le tue prove in chat.`, url(t));
}

/** Decided by the platform on the evidence (admin route): capture all, part, or nothing. */
export async function resolveDispute(ctx: Ctx, taskId: string, outcome: 'capture' | 'partial' | 'refund', amountCents?: number) {
  const { db } = ctx;
  const t = getTask(db, taskId);
  if (status(t) !== 'disputed') throw new Fail(409, 'wrong_state', 'Il task non è in contestazione.');
  if (outcome === 'capture') await complete(ctx, taskId, 'dispute');
  else {
    const amount = outcome === 'refund' ? 0 : int(amountCents, 'Importo', 0, MAX_BUDGET_CENTS * 2);
    await settle(ctx, t, amount, amount > 0 ? platformFee(feeOf(db, t), ctx.feePct) : 0);
    db.prepare(`UPDATE tasks SET status = ?, ${outcome === 'refund' ? 'cancelled_at' : 'completed_at'} = ? WHERE id = ?`).run(outcome === 'refund' ? 'cancelled' : 'completed', ctx.now(), taskId);
  }
  db.prepare("UPDATE disputes SET status = 'resolved', outcome = ? WHERE task_id = ?").run(outcome, taskId);
  for (const u of [t.owner_id, t.runner_id]) ctx.notify(String(u), 'Contestazione chiusa', `Abbiamo deciso sulla contestazione di ${title(t)}.`, url(t));
}

// ---------- Chat ----------

/** Who may talk about a task: the owner with each candidate, and the chosen runner. */
function chatAllowed(db: DB, t: Row, a: string, b: string): boolean {
  const owner = String(t.owner_id);
  if (a !== owner && b !== owner) return false;
  const other = a === owner ? b : a;
  if (t.runner_id === other) return true;
  return !!db.prepare("SELECT 1 FROM offers WHERE task_id = ? AND runner_id = ? AND status != 'withdrawn'").get(String(t.id), other);
}

export function sendMessage(ctx: Ctx, fromId: string, taskId: string, b: { to: unknown; text?: unknown; imageId?: unknown; kind?: unknown; amountCents?: unknown }): number {
  const { db } = ctx;
  const t = getTask(db, taskId);
  if (typeof b.to !== 'string' || !chatAllowed(db, t, fromId, b.to)) throw new Fail(403, 'forbidden', 'Non puoi scrivere a questa persona per questo task.');
  const kind = b.kind ?? 'text';
  const accepted = t.runner_id === fromId || t.runner_id === b.to;
  // Text is needed for a substitution, and for a plain message without a photo.
  const textRequired = kind === 'substitution' || (kind === 'text' && typeof b.imageId !== 'string');
  let text = str(b.text, 'Messaggio', 1, 1000, textRequired);
  // Before acceptance, phone numbers, emails and outside payment links are hidden (spec, Chat).
  if (text && !accepted) text = redactContacts(text);
  let image: string | null = null;
  if (typeof b.imageId === 'string') {
    if (!db.prepare('SELECT 1 FROM uploads WHERE id = ? AND user_id = ?').get(b.imageId, fromId)) throw new Fail(400, 'invalid_field', 'Foto non trovata.');
    image = b.imageId;
  }
  let amount: number | null = null;
  if (kind === 'budget_request' || kind === 'substitution') {
    if (t.runner_id !== fromId || !['assigned', 'in_progress'].includes(status(t))) throw new Fail(409, 'wrong_state', 'Solo il runner scelto, con il task in corso, può fare questa richiesta.');
    if (kind === 'budget_request') amount = int(b.amountCents, 'Aumento del budget', 100, MAX_BUDGET_CENTS);
  } else if (kind !== 'text') throw new Fail(400, 'invalid_field', 'Tipo di messaggio non valido.');
  const id = Number(db.prepare('INSERT INTO messages (task_id, from_id, to_id, kind, text, image_id, amount_cents, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(taskId, fromId, b.to, kind, text, image, amount, ctx.now()).lastInsertRowid);
  const from = shortName(getUser(db, fromId).display_name as string | null);
  const body = kind === 'budget_request' ? `${from} chiede di aumentare il budget prodotti.` : kind === 'substitution' ? `${from} propone una sostituzione.` : `${from}: ${text ?? 'foto'}`;
  ctx.notify(b.to, title(t), body.slice(0, 140), `/chat/${taskId}/${fromId}`);
  ctx.events.messageSent?.(id);
  return id;
}

/** The user answers a budget or substitution request. A budget approval creates an extra authorization to pay. */
export async function answerRequest(ctx: Ctx, ownerId: string, messageId: number, approve: boolean): Promise<number | null> {
  const { db } = ctx;
  const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as Row | undefined;
  if (!m || m.to_id !== ownerId || !['budget_request', 'substitution'].includes(String(m.kind))) throw new Fail(404, 'not_found', 'Richiesta inesistente.');
  if (m.answer) throw new Fail(409, 'answered', 'Hai già risposto a questa richiesta.');
  const t = getTask(db, String(m.task_id));
  if (!['assigned', 'in_progress'].includes(status(t))) throw new Fail(409, 'wrong_state', 'Il task non è più in corso.');
  let paymentId: number | null = null;
  if (approve && m.kind === 'budget_request') {
    const amount = Number(m.amount_cents);
    const runner = getUser(db, String(t.runner_id));
    const order = await ctx.payments.createAuthorization({ taskId: String(t.id), amountCents: amount, payeeEmail: (runner.paypal_email as string | null) ?? null, description: `Runner: aumento budget ${String(t.title)}` });
    const now = ctx.now();
    paymentId = Number(db.prepare(`INSERT INTO payments (task_id, kind, provider, provider_order_id, approve_url, status, budget_cents, amount_cents, message_id, created_at, updated_at)
      VALUES (?, 'extra', ?, ?, ?, 'pending_approval', ?, ?, ?, ?, ?)`).run(t.id, ctx.payments.name, order.orderId, order.approveUrl, amount, amount, messageId, now, now).lastInsertRowid);
  }
  db.prepare('UPDATE messages SET answer = ?, answered_at = ? WHERE id = ?').run(approve ? 'approved' : 'rejected', ctx.now(), messageId);
  ctx.notify(String(m.from_id), approve ? 'Richiesta approvata' : 'Richiesta rifiutata', `${title(t)}: ${approve ? 'l’utente ha approvato' : 'l’utente ha rifiutato'} la tua richiesta.`, `/chat/${String(t.id)}/${ownerId}`);
  return paymentId;
}

// ---------- Reviews ----------

export function submitReview(ctx: Ctx, authorId: string, taskId: string, b: { stars: unknown; text?: unknown }) {
  const { db } = ctx;
  const t = getTask(db, taskId);
  const isOwner = t.owner_id === authorId;
  if (!isOwner && t.runner_id !== authorId) throw new Fail(403, 'forbidden', 'Puoi recensire solo i task a cui hai partecipato.');
  const closed = Number(t.completed_at ?? t.cancelled_at ?? 0);
  const ok = status(t) === 'completed' || (status(t) === 'cancelled' && t.started_at !== null);
  if (!ok || closed + REVIEW_WINDOW_MS < ctx.now()) throw new Fail(409, 'wrong_state', 'Questo task non si può più recensire.');
  const stars = int(b.stars, 'Voto', 1, 5);
  const text = str(b.text, 'Recensione', 2, 500, false);
  try {
    db.prepare('INSERT INTO reviews (task_id, author_id, target_id, target_role, stars, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(taskId, authorId, isOwner ? t.runner_id : t.owner_id, isOwner ? 'runner' : 'user', stars, text, ctx.now());
  } catch {
    throw new Fail(409, 'already_reviewed', 'Hai già lasciato una recensione per questo task.');
  }
  const target = String(isOwner ? t.runner_id : t.owner_id);
  ctx.notify(target, 'Nuova recensione', `Hai ricevuto una recensione per ${title(t)}. La vedrai quando avrai lasciato la tua.`, url(t));
}

export function replyReview(ctx: Ctx, userId: string, reviewId: number, text: unknown) {
  const r = ctx.db.prepare('SELECT * FROM reviews WHERE id = ?').get(reviewId) as Row | undefined;
  if (!r || r.target_id !== userId) throw new Fail(404, 'not_found', 'Recensione inesistente.');
  if (r.reply) throw new Fail(409, 'answered', 'Hai già risposto.');
  ctx.db.prepare('UPDATE reviews SET reply = ? WHERE id = ?').run(str(text, 'Risposta', 2, 500), reviewId);
}

// ---------- Scheduled work ----------

/** Deadlines and automatic captures. Runs every minute. */
export async function runJobs(ctx: Ctx) {
  const { db } = ctx;
  const now = ctx.now();
  for (const t of db.prepare("SELECT * FROM tasks WHERE status = 'open' AND deadline < ?").all(now) as Row[]) {
    db.prepare("UPDATE tasks SET status = 'expired' WHERE id = ?").run(t.id);
    db.prepare("UPDATE offers SET status = 'closed' WHERE task_id = ? AND status = 'active'").run(t.id);
    ctx.notify(String(t.owner_id), 'Task scaduto', `${title(t)} è scaduto senza offerte accettate.`, url(t));
  }
  // Accepted but never paid by the deadline: expires, nothing to charge.
  for (const t of db.prepare("SELECT * FROM tasks WHERE status = 'assigned' AND deadline < ?").all(now) as Row[]) {
    if (mainAuthorized(db, String(t.id))) continue;
    await settle(ctx, t, 0, 0);
    db.prepare("UPDATE tasks SET status = 'expired' WHERE id = ?").run(t.id);
  }
  for (const t of db.prepare("SELECT id FROM tasks WHERE status = 'delivered' AND delivered_at < ?").all(now - 24 * 3600_000) as Row[]) {
    await complete(ctx, String(t.id), 'auto').catch((e: unknown) => console.error('Incasso automatico non riuscito:', e instanceof Error ? e.message : e));
  }
}
