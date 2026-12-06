import { createHmac } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import { sql as rawSql } from 'drizzle-orm';
import { buildApp } from '../app.js';
import { createAuth } from '../auth.js';
import { createDb } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { loadEnv } from '../env.js';

export const PUBLIC_URL = 'http://localhost:5173';

/** Frische Test-Datenbank und App. TEST_DATABASE_URL zeigt auf eine leere Datenbank. */
export async function setupTestApp(
  overrides: Record<string, string | undefined> = {},
  extra: { graphFetch?: typeof fetch } = {},
) {
  const env = loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL:
      process.env.TEST_DATABASE_URL ?? 'postgres://teamapp:teamapp@localhost:5432/teamapp_test',
    BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret-1234',
    PUBLIC_URL,
    BOOTSTRAP_ADMIN_EMAIL: 'kevin@keks.test',
    SEED_WORKSPACES:
      'KEKS ARCHITEKTEN:partei:admin;Invention Architekten:partei;studio T:partei;Büro E2:gemeinsam:admin',
    ...overrides,
  });
  const { db, sql } = createDb(env.DATABASE_URL);
  await db.execute(rawSql`drop schema if exists public cascade`);
  await db.execute(rawSql`drop schema if exists drizzle cascade`);
  await db.execute(rawSql`create schema public`);
  await runMigrations(db);
  const auth = createAuth(env, db);
  const app = await buildApp({ env, db, auth, ...extra });
  return { env, db, sql, auth, app, close: async () => (await app.close(), await sql.end()) };
}

export type TestApp = Awaited<ReturnType<typeof setupTestApp>>;

/** Cookies aus einer Antwort für die nächste Anfrage übernehmen. */
export function cookieFrom(res: LightMyRequestResponse, previous = ''): string {
  const jar = new Map<string, string>();
  for (const part of previous.split('; ').filter(Boolean)) {
    const [k, ...v] = part.split('=');
    jar.set(k!, v.join('='));
  }
  for (const c of res.cookies) jar.set(c.name, c.value);
  return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
}

/** TOTP-Code (RFC 6238, SHA-1, 30 s, 6 Stellen) aus einer otpauth-URI. */
export function totpFromUri(uri: string, at = Date.now()): string {
  const secret = new URL(uri).searchParams.get('secret')!;
  const key = base32Decode(secret);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const hmac = createHmac('sha1', key).update(counter).digest();
  const offset = hmac[hmac.length - 1]! & 0xf;
  const code = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return code.toString().padStart(6, '0');
}

function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of input.replace(/=+$/, '').toUpperCase()) {
    bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  }
  const bytes = bits.match(/.{8}/g) ?? [];
  return Buffer.from(bytes.map((b) => parseInt(b, 2)));
}

/** Person über Einladungslink registrieren und 2FA einrichten; liefert Cookie. */
export async function registerWithTwoFactor(t: TestApp, link: string, name: string) {
  const token = link.split('/einladung/')[1]!;
  const password = 'ein-sicheres-passwort';
  const reg = await t.app.inject({
    method: 'POST',
    url: `/api/invitations/${token}/register`,
    headers: { origin: PUBLIC_URL },
    payload: { name, password },
  });
  if (reg.statusCode !== 200) throw new Error(`Registrierung: ${reg.statusCode} ${reg.body}`);
  let cookie = cookieFrom(reg);

  const enable = await t.app.inject({
    method: 'POST',
    url: '/api/auth/two-factor/enable',
    headers: { origin: PUBLIC_URL, cookie },
    payload: { password },
  });
  if (enable.statusCode !== 200) throw new Error(`2FA: ${enable.statusCode} ${enable.body}`);
  cookie = cookieFrom(enable, cookie);
  const { totpURI } = enable.json() as { totpURI: string };
  const verify = await t.app.inject({
    method: 'POST',
    url: '/api/auth/two-factor/verify-totp',
    headers: { origin: PUBLIC_URL, cookie },
    payload: { code: totpFromUri(totpURI) },
  });
  if (verify.statusCode !== 200) throw new Error(`TOTP: ${verify.statusCode} ${verify.body}`);
  return { cookie: cookieFrom(verify, cookie), password, totpURI };
}
