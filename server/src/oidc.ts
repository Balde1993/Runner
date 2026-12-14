import { createPublicKey, verify } from 'node:crypto';

/**
 * Checks the ID tokens that "Sign in with Google" and "Sign in with Apple" give the app (signed
 * JWTs), with the providers' public keys. No library needed: RS256 with node:crypto.
 */

export type Provider = 'google' | 'apple';

/** What the server learns from a valid token. */
export interface Identity {
  provider: Provider;
  /** Stable account id at the provider (Google: never the email, which can change). */
  sub: string;
  /** Null if the provider gave none (Apple, after the first sign-in). */
  email: string | null;
  emailVerified: boolean;
  /** Google only: the name on the account. */
  name: string | null;
}

export type VerifyIdToken = (provider: Provider, token: string) => Promise<Identity>;

export class IdTokenError extends Error {}

const PROVIDERS: Record<Provider, { jwks: string; issuers: string[] }> = {
  google: { jwks: 'https://www.googleapis.com/oauth2/v3/certs', issuers: ['accounts.google.com', 'https://accounts.google.com'] },
  apple: { jwks: 'https://appleid.apple.com/auth/keys', issuers: ['https://appleid.apple.com'] },
};

/** Keys are cached this long: providers rotate them rarely, and a new `kid` triggers a reload. */
const KEYS_TTL_MS = 3600_000;
/** Allowed clock difference with the provider. */
const SKEW_S = 60;

type Jwk = { kid?: string; kty?: string; n?: string; e?: string; alg?: string; use?: string };

export interface VerifierOptions {
  /** Accepted `aud` per provider: Google's web client id(s); Apple's bundle id(s). */
  audiences: Record<Provider, string[]>;
  /** Downloads a JWKS (tests pass their own keys). */
  fetchKeys?: (url: string) => Promise<{ keys: Jwk[] }>;
  now?: () => number;
}

const b64url = (s: string) => Buffer.from(s, 'base64url');

export function createIdTokenVerifier({ audiences, fetchKeys = defaultFetchKeys, now = Date.now }: VerifierOptions): VerifyIdToken {
  const cache = new Map<string, { at: number; keys: Jwk[] }>();
  const keyFor = async (url: string, kid: string): Promise<Jwk | undefined> => {
    const c = cache.get(url);
    let found = c && now() - c.at < KEYS_TTL_MS ? c.keys.find((k) => k.kid === kid) : undefined;
    if (!found) {
      const { keys } = await fetchKeys(url);
      cache.set(url, { at: now(), keys });
      found = keys.find((k) => k.kid === kid);
    }
    return found;
  };

  return async (provider, token) => {
    const p = PROVIDERS[provider];
    const aud = audiences[provider];
    if (!p || !aud?.length) throw new IdTokenError(`Accesso con ${provider} non configurato sul server.`);
    const parts = typeof token === 'string' ? token.split('.') : [];
    if (parts.length !== 3) throw new IdTokenError('Token non valido.');
    let header: { alg?: string; kid?: string };
    let claims: Record<string, unknown>;
    try {
      header = JSON.parse(b64url(parts[0]).toString('utf8'));
      claims = JSON.parse(b64url(parts[1]).toString('utf8'));
    } catch {
      throw new IdTokenError('Token non valido.');
    }
    if (header.alg !== 'RS256' || !header.kid) throw new IdTokenError('Token non valido.');
    const jwk = await keyFor(p.jwks, header.kid);
    if (!jwk) throw new IdTokenError('Chiave del token sconosciuta.');
    const ok = verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key: jwk, format: 'jwk' }), b64url(parts[2]));
    if (!ok) throw new IdTokenError('Firma del token non valida.');

    const t = now() / 1000;
    if (!p.issuers.includes(String(claims.iss))) throw new IdTokenError('Token di un altro emittente.');
    const auds = Array.isArray(claims.aud) ? claims.aud.map(String) : [String(claims.aud)];
    if (!auds.some((a) => aud.includes(a))) throw new IdTokenError('Token per unâ€™altra app.');
    if (typeof claims.exp !== 'number' || claims.exp + SKEW_S < t) throw new IdTokenError('Token scaduto.');
    if (typeof claims.iat === 'number' && claims.iat - SKEW_S > t) throw new IdTokenError('Token dal futuro.');
    if (typeof claims.sub !== 'string' || !claims.sub) throw new IdTokenError('Token senza utente.');

    // Apple sends email_verified as a string "true" in some tokens.
    const verified = claims.email_verified === true || claims.email_verified === 'true';
    return {
      provider,
      sub: claims.sub,
      email: typeof claims.email === 'string' ? claims.email : null,
      emailVerified: verified,
      name: provider === 'google' && typeof claims.name === 'string' ? claims.name : null,
    };
  };
}

async function defaultFetchKeys(url: string): Promise<{ keys: Jwk[] }> {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new IdTokenError(`Chiavi non scaricate (HTTP ${res.status}).`);
  return (await res.json()) as { keys: Jwk[] };
}

/**
 * From the server's environment:
 * - GOOGLE_CLIENT_IDS: the Google OAuth client ids whose tokens are accepted, comma-separated
 *   (the "Web" client id the app passes as webClientId; add the iOS one if tokens carry it).
 * - APPLE_AUDIENCES: bundle ids, comma-separated. Default: the app's, plus Expo Go's outside
 *   production (Sign in with Apple works in Expo Go, whose tokens carry its own bundle id).
 */
export function audiencesFromEnv(env: NodeJS.ProcessEnv = process.env): Record<Provider, string[]> {
  const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const apple = list(env.APPLE_AUDIENCES);
  return {
    google: list(env.GOOGLE_CLIENT_IDS),
    apple: apple.length ? apple : ['it.runnerapp.app', ...(env.NODE_ENV === 'production' ? [] : ['host.exp.Exponent'])],
  };
}
