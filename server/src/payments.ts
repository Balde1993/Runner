import { randomUUID } from 'node:crypto';

/**
 * Protected payments (spec, Pagamenti): the user authorizes fee + products budget when accepting an
 * offer, and only the real amount is captured at the end. The runner is the payee; the platform
 * keeps its commission as a platform fee. Money never goes through the platform's own account.
 *
 * Two providers behind one interface:
 * - simulated: development and Expo Go. Authorizations wait for an in-app "Pay" tap, nothing is charged.
 * - paypal: PayPal Commerce Platform (Orders v2, intent AUTHORIZE). Needs partner approval and the
 *   PAYPAL_* variables; NOT yet tried against the sandbox.
 */

export interface AuthorizeInput {
  taskId: string;
  amountCents: number;
  /** The runner's PayPal email: the payee. */
  payeeEmail: string | null;
  description: string;
}

export interface AuthorizeResult {
  orderId: string;
  /** Page where the user approves the payment; null when approval happens in the app (simulated). */
  approveUrl: string | null;
}

export interface PaymentProvider {
  name: 'simulated' | 'paypal';
  /** Creates the order to approve. */
  createAuthorization(p: AuthorizeInput): Promise<AuthorizeResult>;
  /** After the user approved: authorizes the order, returns the authorization id. */
  confirmAuthorization(orderId: string): Promise<string>;
  /** Captures part or all of an authorization; the rest is released. */
  capture(authId: string, amountCents: number, platformFeeCents: number): Promise<void>;
  /** Releases an authorization without charging anything. */
  void(authId: string): Promise<void>;
}

export function createSimulatedProvider(log: (msg: string) => void = () => {}): PaymentProvider {
  return {
    name: 'simulated',
    async createAuthorization(p) {
      const orderId = 'SIM-' + randomUUID();
      log(`[pagamento simulato] ordine ${orderId}: ${(p.amountCents / 100).toFixed(2)} € per ${p.description}`);
      return { orderId, approveUrl: null };
    },
    async confirmAuthorization(orderId) {
      log(`[pagamento simulato] autorizzato ${orderId}`);
      return 'AUTH-' + orderId;
    },
    async capture(authId, amountCents, fee) {
      log(`[pagamento simulato] incassati ${(amountCents / 100).toFixed(2)} € su ${authId} (commissione ${(fee / 100).toFixed(2)} €)`);
    },
    async void(authId) {
      log(`[pagamento simulato] autorizzazione ${authId} annullata`);
    },
  };
}

const value = (cents: number) => (cents / 100).toFixed(2);

/**
 * PayPal Commerce Platform. Environment:
 * PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_ENV=sandbox|live, PAYPAL_BN_CODE (partner
 * attribution id), PAYPAL_RETURN_URL / PAYPAL_CANCEL_URL (pages PayPal sends the user back to).
 */
export function createPayPalProvider(env: NodeJS.ProcessEnv = process.env): PaymentProvider {
  const base = env.PAYPAL_ENV === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
  const id = env.PAYPAL_CLIENT_ID;
  const secret = env.PAYPAL_CLIENT_SECRET;
  if (!id || !secret) throw new Error('PAYPAL_CLIENT_ID e PAYPAL_CLIENT_SECRET sono obbligatori con PAYMENTS=paypal.');
  let token: { value: string; until: number } | null = null;

  const accessToken = async () => {
    if (token && token.until > Date.now() + 60_000) return token.value;
    const res = await fetch(`${base}/v1/oauth2/token`, {
      method: 'POST',
      headers: { Authorization: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials',
    });
    const j = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!res.ok || !j.access_token) throw new Error(`PayPal: token non ottenuto (HTTP ${res.status}).`);
    token = { value: j.access_token, until: Date.now() + (j.expires_in ?? 300) * 1000 };
    return token.value;
  };

  const call = async (path: string, body: unknown) => {
    const res = await fetch(base + path, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${await accessToken()}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
        ...(env.PAYPAL_BN_CODE ? { 'PayPal-Partner-Attribution-Id': env.PAYPAL_BN_CODE } : {}),
      },
      body: JSON.stringify(body ?? {}),
    });
    const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new Error(`PayPal ${path}: HTTP ${res.status} ${JSON.stringify(j).slice(0, 300)}`);
    return j;
  };

  return {
    name: 'paypal',
    async createAuthorization(p) {
      const order = (await call('/v2/checkout/orders', {
        intent: 'AUTHORIZE',
        purchase_units: [{
          reference_id: p.taskId,
          description: p.description.slice(0, 127),
          amount: { currency_code: 'EUR', value: value(p.amountCents) },
          ...(p.payeeEmail ? { payee: { email_address: p.payeeEmail } } : {}),
        }],
        application_context: { return_url: env.PAYPAL_RETURN_URL, cancel_url: env.PAYPAL_CANCEL_URL, user_action: 'CONTINUE' },
      })) as { id: string; links?: { rel: string; href: string }[] };
      const approve = order.links?.find((l) => l.rel === 'approve' || l.rel === 'payer-action')?.href ?? null;
      return { orderId: order.id, approveUrl: approve };
    },
    async confirmAuthorization(orderId) {
      const r = (await call(`/v2/checkout/orders/${encodeURIComponent(orderId)}/authorize`, {})) as {
        purchase_units?: { payments?: { authorizations?: { id: string }[] } }[];
      };
      const auth = r.purchase_units?.[0]?.payments?.authorizations?.[0]?.id;
      if (!auth) throw new Error('PayPal: autorizzazione mancante nella risposta.');
      return auth;
    },
    async capture(authId, amountCents, platformFeeCents) {
      await call(`/v2/payments/authorizations/${encodeURIComponent(authId)}/capture`, {
        amount: { currency_code: 'EUR', value: value(amountCents) },
        final_capture: true,
        ...(platformFeeCents > 0 ? { payment_instruction: { platform_fees: [{ amount: { currency_code: 'EUR', value: value(platformFeeCents) } }] } } : {}),
      });
    },
    async void(authId) {
      await call(`/v2/payments/authorizations/${encodeURIComponent(authId)}/void`, {});
    },
  };
}

export function createProvider(env: NodeJS.ProcessEnv = process.env): PaymentProvider {
  if (env.PAYMENTS === 'paypal') return createPayPalProvider(env);
  if (env.NODE_ENV === 'production') throw new Error('In produzione imposta PAYMENTS=paypal: il pagamento simulato non incassa nulla.');
  return createSimulatedProvider((m) => console.log(m));
}
