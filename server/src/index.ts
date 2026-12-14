import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { logger } from 'hono/logger';
import { DEFAULT_PLATFORM_FEE_PCT } from '../../shared/rules.ts';
import { createApp, type SmsSender } from './app.ts';
import { openDb } from './db.ts';
import { demoBots, seedDemo } from './demo.ts';
import { audiencesFromEnv, createIdTokenVerifier } from './oidc.ts';
import { createProvider } from './payments.ts';
import { createPhotonPlaces } from './places.ts';
import { createNotifier, createPusher } from './push.ts';
import { runJobs, type Ctx } from './tasks.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
const production = process.env.NODE_ENV === 'production';

const dataDir = process.env.DATA_DIR ?? join(root, 'data');
mkdirSync(dataDir, { recursive: true });

/** SECRET is required in production; in development one is created once and kept in data/. */
function secret(): string {
  if (process.env.AUTH_SECRET) return process.env.AUTH_SECRET;
  if (production) throw new Error('Imposta AUTH_SECRET in produzione.');
  const f = join(dataDir, 'dev-secret');
  if (!existsSync(f)) writeFileSync(f, randomBytes(32).toString('hex'));
  return readFileSync(f, 'utf8').trim();
}

/** No SMS provider yet: in development the code is printed here. */
const sms: SmsSender = async (phone, code) => {
  if (production) throw new Error('Invio SMS non configurato.');
  console.log(`\n  >> Codice di verifica per ${phone}: ${code}   (SMS non inviato in sviluppo)\n`);
};

const db = openDb(join(dataDir, 'runner.db'));
const demo = !production && process.env.DEMO !== '0';
if (demo) seedDemo(db, Date.now());

const ctx: Ctx = {
  db,
  now: Date.now,
  payments: createProvider(),
  feePct: Number(process.env.PLATFORM_FEE_PCT ?? DEFAULT_PLATFORM_FEE_PCT),
  notify: createNotifier(db, createPusher(), Date.now),
  events: {},
};
if (demo) ctx.events = demoBots(() => ctx);

const app = new Hono();
app.use('*', logger());
app.route('/', createApp({
  ctx,
  secret: secret(),
  uploadsDir: join(dataDir, 'uploads'),
  verifyIdToken: createIdTokenVerifier({ audiences: audiencesFromEnv() }),
  sms,
  demo,
  adminToken: process.env.ADMIN_TOKEN,
  places: createPhotonPlaces(),
}));

// Deadlines and automatic captures, every minute.
setInterval(() => { runJobs(ctx).catch((e: unknown) => console.error('Job non riuscito:', e)); }, 60_000);

const port = Number(process.env.PORT ?? 3100);
const hostname = process.env.HOST ?? '0.0.0.0';
serve({ fetch: app.fetch, port, hostname }, () => {
  const lan = Object.values(networkInterfaces()).flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => `http://${a!.address}:${port}`);
  console.log(`Runner API in ascolto su http://${hostname === '0.0.0.0' ? 'localhost' : hostname}:${port}`);
  if (lan.length && hostname === '0.0.0.0') console.log(`Dal telefono (stessa rete Wi-Fi): ${lan.join(', ')}`);
  console.log(`Pagamenti: ${ctx.payments.name === 'simulated' ? 'SIMULATI (nessun addebito reale)' : 'PayPal'}${demo ? ' · Profili demo e bot attivi' : ''}`);
});
