import { randomUUID } from 'node:crypto';
import type { DB, Row } from './db.ts';
import {
  acceptOffer, addProof, complete, confirmPayment, deliver, getTask, makeOffer, pickUp, sendMessage, sharePhone, startTask, submitReview, answerRequest, type Ctx, type TaskEvents,
} from './tasks.ts';

/**
 * Development only: demo accounts to sign in from Expo Go without Google or Apple, and "bots"
 * that play the other side, so one phone can try the whole flow:
 * - Marco and Sara (runners) bid on tasks published in Milano, then shop and deliver once paid;
 * - Luca (user) publishes tasks, accepts offers, pays, confirms and reviews.
 * Bots act through the same functions as people, so they follow the same rules.
 */

const CITY = 'Milano';
const MIN = 60_000;

type Seed = { key: string; name: string; runner: boolean; bot: boolean };
const PEOPLE: Seed[] = [
  { key: 'giulia', name: 'Giulia Rossi', runner: true, bot: false },
  { key: 'paolo', name: 'Paolo Bianchi', runner: true, bot: false },
  { key: 'marco', name: 'Marco Verdi', runner: true, bot: true },
  { key: 'sara', name: 'Sara Colombo', runner: true, bot: true },
  { key: 'luca', name: 'Luca Ferrari', runner: false, bot: true },
];

const idOf = (db: DB, key: string) => String((db.prepare('SELECT id FROM users WHERE email = ?').get(`${key}@demo.runner`) as Row).id);

/** Creates the demo accounts and a few tasks, once. */
export function seedDemo(db: DB, now: number) {
  if (db.prepare('SELECT 1 FROM users WHERE demo = 1').get()) return;
  for (const p of PEOPLE) {
    db.prepare(`INSERT INTO users (id, email, display_name, city, phone, phone_verified, runner_active, paypal_email, birth_date, runner_terms_at, demo, bot, created_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, '1990-01-01', ?, 1, ?, ?)`)
      .run(randomUUID(), `${p.key}@demo.runner`, p.name, CITY, '+390000000000', p.runner ? 1 : 0, p.runner ? `${p.key}@demo.runner` : null, p.runner ? now : null, p.bot ? 1 : 0, now - 90 * 24 * 60 * MIN);
  }
  const luca = idOf(db, 'luca');
  const tasks = [
    { title: 'Spesa al supermercato', category: 'spesa', items: 'Latte intero 2 l, pane in cassetta, 6 uova, mele, caffè macinato', desc: 'Spesa per la settimana, va bene qualsiasi supermercato in zona Navigli.', fee: 800, hours: 5 },
    { title: 'Ritiro in farmacia', category: 'farmacia', items: 'Tachipirina 1000 (da banco), cerotti, termometro digitale', desc: 'Farmacia di Corso di Porta Ticinese, consegna al 3º piano senza ascensore.', fee: 600, hours: 3 },
    { title: 'Ritirare un pacco in tabaccheria', category: 'ritiro', items: null, desc: 'Pacco già pagato, intestato a Luca Ferrari. Codice ritiro in chat dopo l’accettazione.', fee: 500, hours: 24 },
  ];
  for (const t of tasks) {
    db.prepare(`INSERT INTO tasks (id, owner_id, title, description, category, items, city, pickup_address, delivery_address, max_fee_cents, instant_accept, deadline, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'Via Vigevano 12, Milano', ?, 0, ?, 'open', ?)`)
      .run(randomUUID(), luca, t.title, t.desc, t.category, t.items, CITY, t.fee, now + t.hours * 60 * MIN, now);
  }
}

/** The bots' reactions. `delay` is scaled down in tests. */
export function demoBots(getCtx: () => Ctx, delay = (ms: number) => ms): TaskEvents {
  const later = (ms: number, what: string, fn: () => unknown) => {
    setTimeout(() => {
      Promise.resolve().then(fn).catch((e: unknown) => console.log(`[demo] ${what} non riuscito: ${e instanceof Error ? e.message : e}`));
    }, delay(ms));
  };
  const isBot = (db: DB, id: string | null) => !!id && !!db.prepare('SELECT 1 FROM users WHERE id = ? AND bot = 1').get(id);
  const bots = (db: DB) => db.prepare("SELECT id FROM users WHERE bot = 1 AND runner_active = 1 ORDER BY display_name").all() as Row[];

  return {
    /** A task in Milano gets offers from the bot runners after a few seconds. */
    taskCreated(taskId) {
      const { db } = getCtx();
      const t = getTask(db, taskId);
      if (String(t.city).toLowerCase() !== CITY.toLowerCase() || isBot(db, String(t.owner_id))) return;
      bots(db).forEach((b, i) => later(5000 + i * 6000, 'offerta del bot', async () => {
        const ctx = getCtx();
        const task = getTask(ctx.db, taskId);
        const max = Number(task.max_fee_cents);
        // The second bot asks the maximum (it takes an "accetta subito" task), the first a bit less.
        const fee = i === 0 ? Math.max(100, Math.round((max * 0.8) / 50) * 50) : max;
        const eta = Math.min(Number(task.deadline), ctx.now() + 45 * MIN);
        await makeOffer(ctx, String(b.id), taskId, { feeCents: fee, etaAt: eta, message: i === 0 ? 'Ciao! Sono in zona, posso partire subito.' : 'Disponibile, ho la bici.' });
      }));
    },

    /** Someone bid on a bot's task: the bot accepts the first offer and pays. */
    offerMade(taskId, offerId) {
      const { db } = getCtx();
      const t = getTask(db, taskId);
      if (!isBot(db, String(t.owner_id)) || t.status !== 'open') return;
      later(6000, 'accettazione del bot', () => acceptOffer(getCtx(), String(t.owner_id), taskId, offerId, t.category === 'ritiro' ? 0 : 3000));
    },

    assigned(taskId) {
      const ctx = getCtx();
      const t = getTask(ctx.db, taskId);
      if (!isBot(ctx.db, String(t.owner_id))) return;
      const p = ctx.db.prepare("SELECT id FROM payments WHERE task_id = ? AND kind = 'main' AND status = 'pending_approval'").get(taskId) as Row | undefined;
      if (p) later(3000, 'pagamento del bot', () => confirmPayment(getCtx(), String(t.owner_id), Number(p.id)));
    },

    /** A bot runner, once paid, starts, shops (receipt at 70% of the budget) and delivers. */
    paymentAuthorized(taskId, paymentId) {
      const ctx = getCtx();
      const t = getTask(ctx.db, taskId);
      const runner = String(t.runner_id);
      if (!isBot(ctx.db, runner)) return;
      const main = (ctx.db.prepare('SELECT kind FROM payments WHERE id = ?').get(paymentId) as Row).kind === 'main';
      if (!main) return;
      later(4000, 'partenza del bot', () => startTask(getCtx(), runner, taskId));
      later(10000, 'scontrino del bot', () => {
        const c = getCtx();
        const budget = Number(getTask(c.db, taskId).budget_cents ?? 0);
        if (budget > 0) addProof(c, runner, taskId, { kind: 'receipt', amountCents: Math.round(budget * 0.7), note: 'Foto simulata (runner di prova)' }, { allowNoImage: true });
        pickUp(c, runner, taskId);
        sharePhone(c, runner, taskId, true);
      });
      later(20000, 'consegna del bot', () => {
        const c = getCtx();
        addProof(c, runner, taskId, { kind: 'delivery', note: 'Consegnato alla porta (runner di prova)' }, { allowNoImage: true });
        deliver(c, runner, taskId);
      });
    },

    /** A real runner delivered a bot's task: the bot confirms and reviews. */
    delivered(taskId) {
      const ctx = getCtx();
      const t = getTask(ctx.db, taskId);
      if (!isBot(ctx.db, String(t.owner_id))) return;
      later(5000, 'conferma del bot', () => complete(getCtx(), taskId, { ownerId: String(t.owner_id) }));
    },

    /** Bots review the other party once the task is completed. */
    completed(taskId) {
      const ctx = getCtx();
      const t = getTask(ctx.db, taskId);
      for (const id of [String(t.owner_id), String(t.runner_id)]) {
        if (isBot(ctx.db, id)) later(3000, 'recensione del bot', () => submitReview(getCtx(), id, taskId, { stars: 5, text: 'Tutto perfetto, grazie! (recensione di prova)' }));
      }
    },

    /** Bots answer chats: they approve requests and reply to messages. */
    messageSent(messageId) {
      const ctx = getCtx();
      const m = ctx.db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as Row;
      const to = String(m.to_id);
      if (!isBot(ctx.db, to)) return;
      if (m.kind === 'budget_request' || m.kind === 'substitution') {
        later(3000, 'risposta del bot', async () => {
          const c = getCtx();
          const paymentId = await answerRequest(c, to, messageId, true);
          if (paymentId) await confirmPayment(c, to, paymentId);
        });
      } else if (m.kind === 'text') {
        later(3000, 'risposta del bot', () => sendMessage(getCtx(), to, String(m.task_id), { to: String(m.from_id), text: 'Va bene, grazie! (risposta automatica del profilo di prova)' }));
      }
    },
  };
}
