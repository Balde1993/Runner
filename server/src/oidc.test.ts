import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './app.ts';
import { openDb } from './db.ts';
import { createSimulatedProvider } from './payments.ts';
import { createIdTokenVerifier, IdTokenError, type Provider } from './oidc.ts';

const GOOGLE_WEB = 'web-123.apps.googleusercontent.com';
const BUNDLE = 'it.runnerapp.app';
const NOW = new Date(2026, 11, 10, 10).getTime();

/** A provider's signing key, as the JWKS endpoint would publish it. */
function keyPair(kid: string) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { kid, privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' } };
}

const keys = { google: keyPair('g1'), apple: keyPair('a1'), stranger: keyPair('x1') };

/** A signed ID token, valid unless `claims` say otherwise. */
function idToken(provider: Provider, claims: Record<string, unknown>, key = keys[provider]) {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const t = Math.floor(NOW / 1000);
  const body = {
    iss: provider === 'google' ? 'https://accounts.google.com' : 'https://appleid.apple.com',
    aud: provider === 'google' ? GOOGLE_WEB : BUNDLE,
    iat: t, exp: t + 3600,
    ...claims,
  };
  const head = enc({ alg: 'RS256', kid: key.kid, typ: 'JWT' });
  const payload = enc(body);
  return `${head}.${payload}.${sign('RSA-SHA256', Buffer.from(`${head}.${payload}`), key.privateKey).toString('base64url')}`;
}

function verifier() {
  const downloads: string[] = [];
  const verify = createIdTokenVerifier({
    audiences: { google: [GOOGLE_WEB], apple: [BUNDLE] },
    now: () => NOW,
    fetchKeys: async (url) => {
      downloads.push(url);
      return { keys: [url.includes('google') ? keys.google.jwk : keys.apple.jwk] };
    },
  });
  return { verify, downloads };
}

test('ID tokens: valid ones give the identity; forged, expired or foreign ones are refused', async () => {
  const { verify, downloads } = verifier();
  const g = await verify('google', idToken('google', { sub: 'g-1', email: 'Anna@Gmail.com', email_verified: true, name: 'Anna Bianchi' }));
  assert.deepEqual(g, { provider: 'google', sub: 'g-1', email: 'Anna@Gmail.com', emailVerified: true, name: 'Anna Bianchi' });
  const a = await verify('apple', idToken('apple', { sub: 'a-1', email: 'x@privaterelay.appleid.com', email_verified: 'true' }));
  assert.equal(a.emailVerified, true);
  assert.equal(a.name, null);
  await verify('google', idToken('google', { sub: 'g-2' }));
  assert.equal(downloads.length, 2, 'keys are downloaded once per provider');

  const refused = async (p: Provider, tok: string, why: RegExp) =>
    assert.rejects(verify(p, tok), (e: unknown) => e instanceof IdTokenError && why.test(e.message));
  await refused('google', idToken('google', { sub: 'g', aud: 'other-app' }), /altra app/);
  await refused('google', idToken('google', { sub: 'g', iss: 'https://evil.example' }), /emittente/);
  await refused('google', idToken('google', { sub: 'g', exp: Math.floor(NOW / 1000) - 3600 }), /scaduto/);
  await refused('apple', idToken('google', { sub: 'g' }), /sconosciuta/);
  await refused('google', idToken('google', { sub: 'g' }, { ...keys.stranger, kid: 'g1' }), /Firma/);
  await refused('google', 'not-a-jwt', /non valido/);
});


function setup() {
  const db = openDb(':memory:');
  const app = createApp({
    ctx: { db, now: () => NOW, payments: createSimulatedProvider(), feePct: 10, notify: () => {}, events: {} },
    secret: 's', uploadsDir: mkdtempSync(join(tmpdir(), 'runner-')), verifyIdToken: verifier().verify, sms: async () => {}, demo: false,
  });
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  };
  const social = (provider: Provider, claims: Record<string, unknown>, extra: object = {}) =>
    call('POST', '/auth/social', { provider, idToken: idToken(provider, claims), ...extra });
  return { db, call, social };
}

test('Google / Apple sign-in: new account, same account next time, same person across providers', async () => {
  const s = setup();
  const first = await s.social('google', { sub: 'g-1', email: 'Anna@Gmail.com', email_verified: true, name: 'Anna Bianchi' });
  assert.equal(first.status, 200);
  assert.equal(first.json.isNew, true);
  assert.equal(first.json.user.email, 'anna@gmail.com');
  assert.equal(first.json.user.name, 'Anna Bianchi');
  assert.equal(first.json.user.phoneVerified, false);

  // Next time the Google id is enough, even if the email on the Google account changed.
  const again = await s.social('google', { sub: 'g-1', email: 'new@gmail.com', email_verified: true });
  assert.equal(again.json.isNew, false);
  assert.equal(again.json.user.id, first.json.user.id);

  // Apple with the same verified email reaches the same account; then the Apple id alone does.
  const apple = await s.social('apple', { sub: 'a-9', email: 'anna@gmail.com', email_verified: 'true' });
  assert.equal(apple.json.user.id, first.json.user.id);
  assert.equal((await s.social('apple', { sub: 'a-9' })).json.user.id, first.json.user.id, 'Apple sends the email only the first time');

  // A new Apple id without email still gets an account (the name comes from the app).
  const hidden = await s.social('apple', { sub: 'a-new' }, { name: 'Bruno' });
  assert.equal(hidden.json.isNew, true);
  assert.equal(hidden.json.user.name, 'Bruno');

  assert.equal((await s.social('google', { sub: 'g-1', aud: 'other' })).status, 401);
  assert.equal((await s.call('POST', '/auth/social', { provider: 'facebook', idToken: 'x' })).status, 400);
  assert.equal((await s.call('GET', '/me', undefined, first.json.token)).json.user.id, first.json.user.id);
  assert.equal((await s.call('GET', '/auth/demo')).json.accounts.length, 0, 'no demo accounts when demo is off');
});
