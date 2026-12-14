/**
 * Rules of the task lifecycle shared by app and server: states, amounts, cancellations and the
 * filter for prohibited items. Amounts are always integer euro cents.
 */

export type TaskStatus = 'open' | 'assigned' | 'in_progress' | 'delivered' | 'disputed' | 'completed' | 'cancelled' | 'expired';

export const STATUS_LABEL: Record<TaskStatus, string> = {
  open: 'Aperto',
  assigned: 'Assegnato',
  in_progress: 'In corso',
  delivered: 'Consegnato',
  disputed: 'In contestazione',
  completed: 'Completato',
  cancelled: 'Annullato',
  expired: 'Scaduto',
};

export const ACTIVE_STATUSES: TaskStatus[] = ['open', 'assigned', 'in_progress', 'delivered', 'disputed'];
/** User and chosen runner can share their phone numbers from acceptance until the task closes. */
export const CONTACT_STATUSES: TaskStatus[] = ['assigned', 'in_progress', 'delivered', 'disputed'];

export const CATEGORIES = [
  { id: 'spesa', label: 'Spesa' },
  { id: 'farmacia', label: 'Farmacia' },
  { id: 'ritiro', label: 'Ritiro ordine' },
  { id: 'acquisti', label: 'Acquisti' },
  { id: 'altro', label: 'Altro' },
] as const;
export type Category = (typeof CATEGORIES)[number]['id'];
export const isCategory = (v: unknown): v is Category => CATEGORIES.some((c) => c.id === v);

const HOUR = 3600_000;
/** After a documented delivery the payment is captured automatically if the user does nothing. */
export const AUTO_CAPTURE_MS = 24 * HOUR;
/** A dispute can be opened this long after delivery. */
export const DISPUTE_WINDOW_MS = 24 * HOUR;
/** Reviews become visible when both are written, or this long after completion. */
export const REVIEW_WINDOW_MS = 7 * 24 * HOUR;
/** How long the runner waits for an unreachable user before the wait counts as a delivery. */
export const WAIT_MINUTES = 15;
/** Platform commission on the runner's fee, in percent (spec: value still to decide). */
export const DEFAULT_PLATFORM_FEE_PCT = 10;

export const MIN_FEE_CENTS = 100;
export const MAX_FEE_CENTS = 20_000;
export const MAX_BUDGET_CENTS = 50_000;

export function platformFee(feeCents: number, pct = DEFAULT_PLATFORM_FEE_PCT): number {
  return Math.round((feeCents * pct) / 100);
}

/**
 * What is captured when a task is completed: the receipt (never more than the products budget the
 * user authorized, extra authorizations included) plus the runner's fee.
 */
export function captureAmount(p: { receiptCents: number | null; budgetCents: number; feeCents: number }): { products: number; total: number } {
  const products = Math.max(0, Math.min(p.receiptCents ?? 0, p.budgetCents));
  return { products, total: products + p.feeCents };
}

export type Canceller = 'owner' | 'runner';

/**
 * Outcome of a cancellation (spec, "Casi particolari"):
 * - the user cancels before the runner starts: nothing is charged;
 * - after the start but before the purchase: only the fee;
 * - after the purchase (a receipt exists): receipt + fee;
 * - the runner cancels before buying: the authorization is voided and the task reopens.
 * Null: that party cannot cancel now.
 */
export function cancelOutcome(status: TaskStatus, by: Canceller, hasReceipt: boolean): { charge: 'none' | 'fee' | 'receipt_and_fee'; next: 'cancelled' | 'open' } | null {
  if (by === 'owner') {
    if (status === 'open' || status === 'assigned') return { charge: 'none', next: 'cancelled' };
    if (status === 'in_progress') return { charge: hasReceipt ? 'receipt_and_fee' : 'fee', next: 'cancelled' };
    return null;
  }
  if ((status === 'assigned' || status === 'in_progress') && !hasReceipt) return { charge: 'none', next: 'open' };
  return null;
}

/**
 * Words that block a task (spec: articoli vietati), case-insensitive. A whole word or phrase must
 * match ("arma" does not block "armadio"); a trailing * matches any ending ("sigarett*").
 */
const PROHIBITED = ['arma', 'armi', 'pistola', 'pistole', 'fucile', 'fucili', 'munizion*', 'droga', 'droghe', 'cocaina', 'eroina', 'marijuana', 'hashish', 'cannabis', 'contanti', 'bancomat', 'carta di credito', 'passaporto', 'carta d identità', 'animale vivo', 'animali vivi', 'ricetta medica', 'ricetta rossa', 'ricetta bianca', 'con ricetta', 'ricetta del medico'];
/** Items with an age limit: not in the MVP until identity verification exists (spec, roadmap 1). */
const AGE_RESTRICTED = ['sigarett*', 'tabacc*', 'iqos', 'svapo', 'sigaro', 'sigari', 'alcol*', 'alcool*', 'vino', 'vini', 'birra', 'birre', 'liquor*', 'superalcolic*', 'vodka', 'whisky', 'gin', 'rum', 'grappa', 'amaro', 'spumante', 'prosecco', 'gratta e vinci', 'scommess*'];

export type ContentCheck = { ok: true } | { ok: false; reason: 'prohibited' | 'age_restricted'; word: string };

export function checkContent(...texts: (string | null | undefined)[]): ContentCheck {
  const text = ' ' + texts.filter(Boolean).join(' ').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ') + ' ';
  const hit = (list: string[]) => list.find((w) => (w.endsWith('*') ? text.includes(' ' + w.slice(0, -1)) : text.includes(` ${w} `)));
  const p = hit(PROHIBITED);
  if (p) return { ok: false, reason: 'prohibited', word: p.replace('*', '') };
  const a = hit(AGE_RESTRICTED);
  if (a) return { ok: false, reason: 'age_restricted', word: a.replace('*', '') };
  return { ok: true };
}

export function contentMessage(c: Exclude<ContentCheck, { ok: true }>): string {
  return c.reason === 'prohibited'
    ? `Questo task contiene un articolo vietato su Runner («${c.word}»).`
    : `Articoli con limite d'età («${c.word}») non sono ancora disponibili: arriveranno con la verifica dell'identità.`;
}

/** "12,50 €" */
export function euro(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  return `${sign}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')} €`;
}

/** Parses "12", "12,5", "12.50" into cents; null if not a valid amount. */
export function parseEuro(v: string): number | null {
  const m = /^\s*(\d{1,5})(?:[.,](\d{1,2}))?\s*€?\s*$/.exec(v);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '0').padEnd(2, '0'));
}

/** Masks phone numbers and emails in chat text before an offer is accepted (spec, Chat). */
export function redactContacts(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email nascosta]')
    .replace(/(?:\+|00)?\d[\d\s./-]{7,}\d/g, '[numero nascosto]')
    .replace(/https?:\/\/\S*(paypal|satispay|revolut)\S*/gi, '[link nascosto]');
}
