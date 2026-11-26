import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import { SignJWT, errors, exportSPKI, generateKeyPair, createLocalJWKSet, exportJWK, type JWK } from 'jose';
import {
  AuthError,
  createJwtVerifier,
  normaliseEmail,
  parseAdminEmails,
  resolveAdmin,
  type TokenVerifier,
} from '../src/auth';
import type { SqlFunction } from '../src/db';

const SUPABASE_URL = 'http://127.0.0.1:54321';
const ISSUER = `${SUPABASE_URL}/auth/v1`;
const USER_ID = '00000000-0000-4000-8000-0000000000aa';

type Key = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];

let privateKey: Key;
let otherKey: Key;
let publicPem: string;
let verifier: TokenVerifier;

interface TokenOptions {
  iss?: string;
  aud?: string;
  role?: string;
  sub?: string | null;
  exp?: string | number;
  email?: string;
  key?: Key;
}

async function sign(options: TokenOptions = {}): Promise<string> {
  const claims: Record<string, unknown> = { role: options.role ?? 'authenticated' };
  if (options.email !== undefined) {
    claims['email'] = options.email;
  }
  let jwt = new SignJWT(claims)
    .setProtectedHeader({ alg: 'ES256', kid: 'test-key' })
    .setIssuedAt()
    .setIssuer(options.iss ?? ISSUER)
    .setAudience(options.aud ?? 'authenticated')
    .setExpirationTime(options.exp ?? '5m');
  if (options.sub !== null) {
    jwt = jwt.setSubject(options.sub ?? USER_ID);
  }
  return jwt.sign(options.key ?? privateKey);
}

function b64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

before(async () => {
  const pair = await generateKeyPair('ES256', { extractable: true });
  privateKey = pair.privateKey;
  otherKey = (await generateKeyPair('ES256')).privateKey;
  publicPem = await exportSPKI(pair.publicKey);
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: 'test-key', alg: 'ES256', use: 'sig' };
  verifier = createJwtVerifier({ supabaseUrl: SUPABASE_URL, keys: createLocalJWKSet({ keys: [jwk] }) });
});

async function assertRejected(token: string): Promise<void> {
  await assert.rejects(
    () => verifier.verify(token),
    (error: unknown) => error instanceof AuthError && error.code === 'unauthorized',
  );
}

describe('JWT verifier', () => {
  it('accepts a valid token and returns the user id and email', async () => {
    const user = await verifier.verify(await sign({ email: 'Someone@Example.com' }));
    assert.equal(user.userId, USER_ID);
    assert.equal(user.email, 'Someone@Example.com');
  });

  it('returns a null email when the claim is absent', async () => {
    assert.equal((await verifier.verify(await sign())).email, null);
  });

  it('rejects an expired token', async () => {
    await assertRejected(await sign({ exp: Math.floor(Date.now() / 1000) - 120 }));
  });

  it('rejects the wrong issuer and the wrong audience', async () => {
    await assertRejected(await sign({ iss: 'https://evil.example/auth/v1' }));
    await assertRejected(await sign({ aud: 'something-else' }));
  });

  it('rejects the anon role', async () => {
    await assertRejected(await sign({ role: 'anon' }));
  });

  it('rejects a missing or non-UUID subject', async () => {
    await assertRejected(await sign({ sub: null }));
    await assertRejected(await sign({ sub: 'not-a-uuid' }));
  });

  it('rejects alg none', async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({
      iss: ISSUER,
      aud: 'authenticated',
      role: 'authenticated',
      sub: USER_ID,
      exp: now + 300,
    })}.`;
    await assertRejected(token);
  });

  it('rejects an HS256 token signed with the public key text', async () => {
    const secret = new TextEncoder().encode(publicPem);
    const token = await new SignJWT({ role: 'authenticated' })
      .setProtectedHeader({ alg: 'HS256', kid: 'test-key' })
      .setIssuer(ISSUER)
      .setAudience('authenticated')
      .setSubject(USER_ID)
      .setExpirationTime('5m')
      .sign(secret);
    await assertRejected(token);
  });

  it('rejects a token signed by a different key', async () => {
    await assertRejected(await sign({ key: otherKey }));
  });

  it('rejects malformed input', async () => {
    await assertRejected('not.a.jwt');
    await assertRejected('garbage');
  });
  for (const [name, failure] of [
    ['a key fetch failure', new Error('fetch failed')],
    ['a JWKS timeout', new errors.JWKSTimeout()],
  ] as const) {
    it(`reports ${name} as the service being unavailable`, async () => {
      const failing = createJwtVerifier({
        supabaseUrl: SUPABASE_URL,
        keys: async () => {
          throw failure;
        },
      });
      const token = await sign({});
      await assert.rejects(
        () => failing.verify(token),
        (error: unknown) => error instanceof AuthError && error.code === 'auth_unavailable',
      );
    });
  }
});

describe('normaliseEmail', () => {
  it('trims, lowercases and maps googlemail.com to gmail.com', () => {
    assert.equal(normaliseEmail('  Chris@Example.COM '), 'chris@example.com');
    assert.equal(normaliseEmail('Chris@GoogleMail.com'), 'chris@gmail.com');
    assert.equal(normaliseEmail('chris@gmail.com'), 'chris@gmail.com');
  });
});

describe('parseAdminEmails', () => {
  it('splits on commas, semicolons and whitespace and normalises', () => {
    assert.deepEqual(parseAdminEmails(' A@x.com, b@GoogleMail.com;c@x.com\n d@x.com ,, '), [
      'a@x.com',
      'b@gmail.com',
      'c@x.com',
      'd@x.com',
    ]);
  });

  it('returns an empty list for empty or undefined input', () => {
    assert.deepEqual(parseAdminEmails(undefined), []);
    assert.deepEqual(parseAdminEmails(''), []);
    assert.deepEqual(parseAdminEmails('  , ; '), []);
  });
});

describe('resolveAdmin', () => {
  function fakeCall(identity: unknown) {
    const calls: SqlFunction[] = [];
    const call = async <T>(fn: SqlFunction): Promise<T> => {
      calls.push(fn);
      return identity as T;
    };
    return { call, calls };
  }
  const verified = { id: USER_ID, email: 'chrisawmichael@gmail.com', emailVerified: true };
  const admins = parseAdminEmails('chrisawmichael@googlemail.com');

  it('is true for a verified admin, in either googlemail or gmail spelling', async () => {
    const { call, calls } = fakeCall(verified);
    assert.equal(await resolveAdmin({ userId: USER_ID, email: 'chrisawmichael@gmail.com' }, call, admins), true);
    assert.equal(await resolveAdmin({ userId: USER_ID, email: 'chrisawmichael@googlemail.com' }, call, admins), true);
    assert.deepEqual(calls, ['api_auth_identity', 'api_auth_identity']);
  });

  it('is false when the email is not confirmed', async () => {
    const { call } = fakeCall({ ...verified, emailVerified: false });
    assert.equal(await resolveAdmin({ userId: USER_ID, email: verified.email }, call, admins), false);
  });

  it('accepts an uppercase token email', async () => {
    const { call } = fakeCall(verified);
    assert.equal(await resolveAdmin({ userId: USER_ID, email: 'ChrisAWMichael@GMAIL.com' }, call, admins), true);
  });

  it('is false when the token email differs from the database email', async () => {
    const { call } = fakeCall(verified);
    assert.equal(await resolveAdmin({ userId: USER_ID, email: 'someone@else.com' }, call, admins), false);
  });

  it('is false when the email is not in the allowlist', async () => {
    const { call } = fakeCall({ ...verified, email: 'other@gmail.com' });
    assert.equal(await resolveAdmin({ userId: USER_ID, email: 'other@gmail.com' }, call, admins), false);
  });

  it('is false for an unknown identity and for an empty allowlist', async () => {
    assert.equal(await resolveAdmin({ userId: USER_ID, email: verified.email }, fakeCall(null).call, admins), false);
    assert.equal(await resolveAdmin({ userId: USER_ID, email: verified.email }, fakeCall(verified).call, []), false);
  });
});
