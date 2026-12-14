import { captureAmount, CONTACT_STATUSES, DISPUTE_WINDOW_MS, AUTO_CAPTURE_MS, platformFee, REVIEW_WINDOW_MS, type Category, type TaskStatus } from '../../shared/rules.ts';
import type { ContactView, Me, MessageView, OfferView, PaymentView, ProofView, PublicUser, ReviewView, TaskRole, TaskSummary, TaskView } from '../../shared/types.ts';
import type { DB, Row } from './db.ts';

/** Builds the API's views from rows. What each person may see is decided here. */

/** "Giulia Rossi" → "Giulia R." */
export function shortName(name: string | null): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Utente';
  return parts.length === 1 ? parts[0] : `${parts[0]} ${parts.at(-1)![0].toUpperCase()}.`;
}

export const uploadUrl = (id: string | number | null) => (id ? `/uploads/${id}` : null);

/**
 * A review is visible once both parties of the task have written theirs, or when the review
 * window has closed (spec: recensioni cieche).
 */
export const VISIBLE_REVIEW_SQL = `(
  EXISTS (SELECT 1 FROM reviews o WHERE o.task_id = r.task_id AND o.author_id = r.target_id)
  OR (SELECT COALESCE(t.completed_at, t.cancelled_at, 0) FROM tasks t WHERE t.id = r.task_id) + ${REVIEW_WINDOW_MS} < ?
)`;

export function publicUser(db: DB, id: string, now: number): PublicUser {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Row | undefined;
  const rating = (role: 'runner' | 'user') => {
    const r = db.prepare(`SELECT AVG(stars) AS avg, COUNT(*) AS n FROM reviews r WHERE target_id = ? AND target_role = ? AND ${VISIBLE_REVIEW_SQL}`).get(id, role, now) as Row;
    return { avg: r.avg === null ? null : Math.round(Number(r.avg) * 10) / 10, count: Number(r.n) };
  };
  const done = (col: 'owner_id' | 'runner_id') => Number((db.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE ${col} = ? AND status = 'completed'`).get(id) as Row).n);
  return {
    id,
    name: shortName(u ? (u.display_name as string | null) : null),
    city: (u?.city as string | null) ?? null,
    joinedAt: Number(u?.created_at ?? 0),
    verified: u?.identity_verified === 1,
    asRunner: { ...rating('runner'), completed: done('runner_id') },
    asUser: { ...rating('user'), completed: done('owner_id') },
  };
}

export function meView(r: Row): Me {
  const phone = r.phone_verified === 1 && r.phone ? String(r.phone).replace(/^(\+?\d{2,3})\d*(\d{4})$/, '$1 ••• $2') : null;
  return {
    id: String(r.id),
    email: (r.email as string | null) ?? null,
    name: (r.display_name as string | null) ?? null,
    city: (r.city as string | null) ?? null,
    phone,
    phoneVerified: r.phone_verified === 1,
    runnerActive: r.runner_active === 1,
    paypalEmail: (r.paypal_email as string | null) ?? null,
    createdAt: Number(r.created_at),
    demo: r.demo === 1,
  };
}

export function roleOf(db: DB, t: Row, me: string): TaskRole {
  if (t.owner_id === me) return 'owner';
  if (t.runner_id === me) return 'runner';
  const o = db.prepare("SELECT 1 FROM offers WHERE task_id = ? AND runner_id = ? AND status != 'withdrawn'").get(String(t.id), me);
  return o ? 'candidate' : 'viewer';
}

function offerView(db: DB, o: Row, now: number): OfferView {
  return {
    id: Number(o.id),
    runner: publicUser(db, String(o.runner_id), now),
    feeCents: Number(o.fee_cents),
    etaAt: Number(o.eta_at),
    message: (o.message as string | null) ?? null,
    status: o.status as OfferView['status'],
    createdAt: Number(o.created_at),
  };
}

export function paymentView(p: Row): PaymentView {
  return {
    id: Number(p.id),
    kind: p.kind as PaymentView['kind'],
    provider: p.provider as PaymentView['provider'],
    status: p.status as PaymentView['status'],
    amountCents: Number(p.amount_cents),
    capturedCents: Number(p.captured_cents),
    approveUrl: (p.approve_url as string | null) ?? null,
  };
}

export function messageView(m: Row): MessageView {
  return {
    id: Number(m.id),
    fromId: String(m.from_id),
    toId: String(m.to_id),
    kind: m.kind as MessageView['kind'],
    text: (m.text as string | null) ?? null,
    imageUrl: uploadUrl(m.image_id as string | null),
    amountCents: m.amount_cents === null ? null : Number(m.amount_cents),
    answer: (m.answer as MessageView['answer']) ?? null,
    createdAt: Number(m.created_at),
  };
}

export function reviewView(db: DB, r: Row): ReviewView {
  const a = db.prepare('SELECT display_name FROM users WHERE id = ?').get(String(r.author_id)) as Row | undefined;
  return {
    id: Number(r.id),
    taskId: String(r.task_id),
    author: { id: String(r.author_id), name: shortName((a?.display_name as string | null) ?? null) },
    role: r.target_role as ReviewView['role'],
    stars: Number(r.stars),
    text: (r.text as string | null) ?? null,
    reply: (r.reply as string | null) ?? null,
    createdAt: Number(r.created_at),
  };
}

/** Products budget authorized so far: the main authorization plus approved extras. */
export function authorizedBudget(db: DB, taskId: string): number {
  const r = db.prepare("SELECT COALESCE(SUM(budget_cents), 0) AS b FROM payments WHERE task_id = ? AND status IN ('authorized', 'captured')").get(taskId) as Row;
  return Number(r.b);
}

export function receiptAmount(db: DB, taskId: string): number | null {
  const r = db.prepare("SELECT amount_cents FROM proofs WHERE task_id = ? AND kind = 'receipt' ORDER BY id DESC LIMIT 1").get(taskId) as Row | undefined;
  return r ? Number(r.amount_cents) : null;
}

export function summary(db: DB, t: Row, me: string, now: number): TaskSummary {
  const id = String(t.id);
  const accepted = t.accepted_offer_id ? (db.prepare('SELECT fee_cents FROM offers WHERE id = ?').get(Number(t.accepted_offer_id)) as Row | undefined) : undefined;
  return {
    id,
    title: String(t.title),
    category: t.category as Category,
    city: String(t.city),
    status: t.status as TaskStatus,
    maxFeeCents: Number(t.max_fee_cents),
    deadline: Number(t.deadline),
    instantAccept: t.instant_accept === 1,
    offerCount: Number((db.prepare("SELECT COUNT(*) AS n FROM offers WHERE task_id = ? AND status IN ('active', 'accepted')").get(id) as Row).n),
    owner: publicUser(db, String(t.owner_id), now),
    role: roleOf(db, t, me),
    createdAt: Number(t.created_at),
    feeCents: accepted ? Number(accepted.fee_cents) : null,
  };
}

export function taskView(db: DB, t: Row, me: string, now: number, feePct: number): TaskView {
  const s = summary(db, t, me, now);
  const id = s.id;
  const party = s.role === 'owner' || s.role === 'runner';
  const offers = s.role === 'owner'
    ? (db.prepare("SELECT * FROM offers WHERE task_id = ? AND status != 'withdrawn' ORDER BY created_at").all(id) as Row[]).map((o) => offerView(db, o, now))
    : [];
  const mine = s.role !== 'owner' ? (db.prepare('SELECT * FROM offers WHERE task_id = ? AND runner_id = ?').get(id, me) as Row | undefined) : undefined;
  const payments = party ? (db.prepare('SELECT * FROM payments WHERE task_id = ? ORDER BY id').all(id) as Row[]).map(paymentView) : [];
  const proofs: ProofView[] = party
    ? (db.prepare('SELECT * FROM proofs WHERE task_id = ? ORDER BY id').all(id) as Row[]).map((p) => ({
      id: Number(p.id), kind: p.kind as ProofView['kind'], imageUrl: uploadUrl(p.image_id as string | null),
      amountCents: p.amount_cents === null ? null : Number(p.amount_cents), note: (p.note as string | null) ?? null, createdAt: Number(p.created_at),
    }))
    : [];

  let money: TaskView['money'] = null;
  if (party && s.feeCents !== null) {
    const budget = authorizedBudget(db, id);
    const receipt = receiptAmount(db, id);
    const pf = platformFee(s.feeCents, feePct);
    money = {
      feeCents: s.feeCents,
      budgetCents: budget,
      platformFeeCents: pf,
      runnerNetFeeCents: s.feeCents - pf,
      receiptCents: receipt,
      totalCents: receipt === null ? budget + s.feeCents : captureAmount({ receiptCents: receipt, budgetCents: budget, feeCents: s.feeCents }).total,
    };
  }

  const d = db.prepare('SELECT * FROM disputes WHERE task_id = ?').get(id) as Row | undefined;
  const myReviewRow = party ? (db.prepare('SELECT * FROM reviews WHERE task_id = ? AND author_id = ?').get(id, me) as Row | undefined) : undefined;
  const closedAt = Number(t.completed_at ?? t.cancelled_at ?? 0);
  const reviewable = s.status === 'completed' || (s.status === 'cancelled' && t.started_at !== null && t.runner_id !== null);
  const deliveredAt = t.delivered_at === null ? null : Number(t.delivered_at);

  // Chat: the owner talks with every candidate; a candidate or the runner with the owner.
  let chatWith: { id: string; name: string }[] = [];
  if (s.role === 'owner') {
    const ids = new Set<string>((db.prepare("SELECT runner_id FROM offers WHERE task_id = ? AND status != 'withdrawn'").all(id) as Row[]).map((r) => String(r.runner_id)));
    if (t.runner_id) ids.add(String(t.runner_id));
    chatWith = [...ids].map((x) => ({ id: x, name: publicUser(db, x, now).name }));
  } else if (s.role === 'runner' || s.role === 'candidate') {
    chatWith = [{ id: String(t.owner_id), name: s.owner.name }];
  }
  const unread = (other: string) => Number((db.prepare('SELECT COUNT(*) AS n FROM messages WHERE task_id = ? AND from_id = ? AND to_id = ? AND read_at IS NULL').get(id, other, me) as Row).n);

  return {
    ...s,
    description: String(t.description),
    items: (t.items as string | null) ?? null,
    pickupAddress: (t.pickup_address as string | null) ?? null,
    deliveryAddress: party ? String(t.delivery_address) : null,
    runner: t.runner_id ? publicUser(db, String(t.runner_id), now) : null,
    acceptedOfferId: t.accepted_offer_id === null ? null : Number(t.accepted_offer_id),
    offers,
    myOffer: mine ? offerView(db, mine, now) : null,
    payments,
    money,
    proofs,
    startedAt: t.started_at === null ? null : Number(t.started_at),
    pickedUpAt: t.picked_up_at === null ? null : Number(t.picked_up_at),
    contact: contactView(db, t, s.role),
    deliveredAt,
    completedAt: t.completed_at === null ? null : Number(t.completed_at),
    autoCaptureAt: s.status === 'delivered' && deliveredAt !== null ? deliveredAt + AUTO_CAPTURE_MS : null,
    dispute: d && party ? { openedBy: String(d.opened_by), reason: String(d.reason), createdAt: Number(d.created_at) } : null,
    myReview: myReviewRow ? reviewView(db, myReviewRow) : null,
    canReview: party && reviewable && !myReviewRow && closedAt + REVIEW_WINDOW_MS > now,
    canDispute: party && s.status === 'delivered' && deliveredAt !== null && now - deliveredAt <= DISPUTE_WINDOW_MS,
    chatWith: chatWith.map((c) => ({ ...c, unread: unread(c.id) })),
  };
}

/**
 * Phone numbers between the user and the chosen runner: each decides whether to share theirs, and
 * sees the other's only if shared, from acceptance until the task closes.
 */
function contactView(db: DB, t: Row, role: TaskRole): ContactView | null {
  if ((role !== 'owner' && role !== 'runner') || !t.runner_id || !CONTACT_STATUSES.includes(t.status as TaskStatus)) return null;
  const otherId = String(role === 'owner' ? t.runner_id : t.owner_id);
  const mineShared = (role === 'owner' ? t.owner_phone_shared : t.runner_phone_shared) === 1;
  const otherShared = (role === 'owner' ? t.runner_phone_shared : t.owner_phone_shared) === 1;
  const other = db.prepare('SELECT display_name, phone, phone_verified FROM users WHERE id = ?').get(otherId) as Row | undefined;
  return {
    myPhoneShared: mineShared,
    otherName: shortName((other?.display_name as string | null) ?? null),
    otherPhone: otherShared && other?.phone_verified === 1 ? String(other.phone) : null,
  };
}
