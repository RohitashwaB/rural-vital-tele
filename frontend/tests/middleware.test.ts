import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyAccessTokenEdge } from '../src/middleware';

const SECRET = 'test-edge-hmac-secret-32-bytes-long';

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function signJwt(
  payload: Record<string, unknown>,
  options: { header?: Record<string, unknown>; secret?: string } = {},
): Promise<string> {
  const encoder = new TextEncoder();
  const headerB64 = toBase64Url(encoder.encode(JSON.stringify(options.header ?? { alg: 'HS256', typ: 'JWT' })));
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const signingInput = `${headerB64}.${payloadB64}`;

  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(options.secret ?? SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(signingInput));
  return `${signingInput}.${toBase64Url(new Uint8Array(sig))}`;
}

function validClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    sub: 'user-1',
    role: 'DOCTOR',
    iss: 'rural-vital-tele',
    aud: 'rvt-clients',
    exp: Math.floor(Date.now() / 1000) + 300,
    ...overrides,
  };
}

test('verifyAccessTokenEdge accepts valid DOCTOR and ADMIN tokens', async () => {
  const doctorToken = await signJwt(validClaims({ role: 'DOCTOR' }));
  assert.deepEqual(await verifyAccessTokenEdge(doctorToken, SECRET), { role: 'DOCTOR' });

  const adminToken = await signJwt(validClaims({ role: 'ADMIN' }));
  assert.deepEqual(await verifyAccessTokenEdge(adminToken, SECRET), { role: 'ADMIN' });
});

test('verifyAccessTokenEdge rejects wrong secret, tampered payload, and malformed tokens', async () => {
  const token = await signJwt(validClaims({ role: 'DOCTOR' }));
  assert.equal(await verifyAccessTokenEdge(token, 'wrong-secret'), null);

  const [h, , s] = token.split('.');
  const adminPayload = toBase64Url(new TextEncoder().encode(JSON.stringify(validClaims({ role: 'ADMIN' }))));
  assert.equal(await verifyAccessTokenEdge(`${h}.${adminPayload}.${s}`, SECRET), null);

  assert.equal(await verifyAccessTokenEdge('not.a.valid.jwt', SECRET), null);
  assert.equal(await verifyAccessTokenEdge('only-one-segment', SECRET), null);
});

test('verifyAccessTokenEdge rejects expired tokens, bad alg, bad iss/aud, and non-string role', async () => {
  const expired = await signJwt(validClaims({ exp: Math.floor(Date.now() / 1000) - 10 }));
  assert.equal(await verifyAccessTokenEdge(expired, SECRET), null);

  const wrongAlg = await signJwt(validClaims(), { header: { alg: 'HS512', typ: 'JWT' } });
  assert.equal(await verifyAccessTokenEdge(wrongAlg, SECRET), null);

  const wrongIss = await signJwt(validClaims({ iss: 'other-issuer' }));
  assert.equal(await verifyAccessTokenEdge(wrongIss, SECRET), null);

  const wrongAud = await signJwt(validClaims({ aud: 'other-audience' }));
  assert.equal(await verifyAccessTokenEdge(wrongAud, SECRET), null);

  const numericRole = await signJwt(validClaims({ role: 42 }));
  assert.equal(await verifyAccessTokenEdge(numericRole, SECRET), null);
});
