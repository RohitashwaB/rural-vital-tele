import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encode } from 'cbor-x';
import {
  DEFAULT_MAX_CARD_AGE_MS,
  calculateNews2Score,
  getNews2Tier,
  resolveCardScanAction,
  verifyCborCardPayload,
  type CborVitals,
  type VerificationResult,
} from '../src/lib/webCryptoVerifier';

async function generateSigningFixture(kid = 'esp32-kid-1') {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const publicJwk = (await globalThis.crypto.subtle.exportKey(
    'jwk',
    keyPair.publicKey
  )) as JsonWebKey & { kid?: string };
  publicJwk.kid = kid;

  const signPayload = async (
    overrides: Partial<{
      patient_uid: string;
      vitals: Partial<CborVitals>;
      timestamp: number;
      kid: string;
    }> = {}
  ): Promise<Uint8Array> => {
    const unsigned = {
      patient_uid: overrides.patient_uid ?? 'patient-001',
      vitals: {
        spo2: 98,
        hr: 74,
        temp: 36.8,
        bp_sys: 120,
        bp_dia: 80,
        rr: 16,
        acvpu: 'A' as const,
        o2_therapy: false,
        ...overrides.vitals,
      },
      timestamp: overrides.timestamp ?? Math.floor(Date.now() / 1000),
      kid: overrides.kid ?? kid,
    };
    const unsignedBytes = encode(unsigned);
    const sigBuf = await globalThis.crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      keyPair.privateKey,
      unsignedBytes
    );
    return encode({
      ...unsigned,
      sig: new Uint8Array(sigBuf),
    });
  };

  return { publicJwk, signPayload };
}

test('verifyCborCardPayload accepts fresh and 24-hour-old walk-in cards', async () => {
  const { publicJwk, signPayload } = await generateSigningFixture();
  const options = {
    getJwks: async () => ({ keys: [publicJwk] }),
    checkRevoked: async () => false,
  };

  const fresh = await signPayload();
  const freshRes = await verifyCborCardPayload(fresh, options);
  assert.equal(freshRes.valid, true, freshRes.error);
  assert.equal(freshRes.payload?.patient_uid, 'patient-001');

  // 24 hours ago (would have failed under old 5-minute window)
  const dayOldSec = Math.floor((Date.now() - 24 * 60 * 60 * 1000) / 1000);
  const dayOld = await signPayload({ timestamp: dayOldSec });
  const dayOldRes = await verifyCborCardPayload(dayOld, options);
  assert.equal(dayOldRes.valid, true, dayOldRes.error);
  assert.ok(DEFAULT_MAX_CARD_AGE_MS >= 24 * 60 * 60 * 1000);
  assert.ok(DEFAULT_MAX_CARD_AGE_MS <= 72 * 60 * 60 * 1000);
});

test('verifyCborCardPayload rejects expired (>48h) and future (>1h) timestamps', async () => {
  const { publicJwk, signPayload } = await generateSigningFixture();
  const options = {
    getJwks: async () => ({ keys: [publicJwk] }),
    checkRevoked: async () => false,
  };

  const tooOldSec = Math.floor((Date.now() - 72 * 60 * 60 * 1000) / 1000);
  const tooOldRes = await verifyCborCardPayload(await signPayload({ timestamp: tooOldSec }), options);
  assert.equal(tooOldRes.valid, false);
  assert.match(tooOldRes.error ?? '', /too old/i);

  const tooFutureSec = Math.floor((Date.now() + 2 * 60 * 60 * 1000) / 1000);
  const tooFutureRes = await verifyCborCardPayload(await signPayload({ timestamp: tooFutureSec }), options);
  assert.equal(tooFutureRes.valid, false);
  assert.match(tooFutureRes.error ?? '', /future/i);
});

test('verifyCborCardPayload rejects tampered payloads and out-of-range vitals', async () => {
  const { publicJwk, signPayload } = await generateSigningFixture();
  const options = {
    getJwks: async () => ({ keys: [publicJwk] }),
    checkRevoked: async () => false,
  };

  const validBytes = await signPayload({ vitals: { spo2: 96 } });
  const tamperedObj = {
    patient_uid: 'patient-001',
    vitals: { spo2: 85, hr: 74, temp: 36.8, bp_sys: 120, bp_dia: 80, rr: 16, acvpu: 'A', o2_therapy: false },
    timestamp: Math.floor(Date.now() / 1000),
    kid: 'esp32-kid-1',
    sig: new Uint8Array(64),
  };
  const tamperedRes = await verifyCborCardPayload(encode(tamperedObj), options);
  assert.equal(tamperedRes.valid, false);
  assert.ok(validBytes.byteLength > 64);

  const badVitals = await signPayload({ vitals: { spo2: 120 } });
  const badVitalsRes = await verifyCborCardPayload(badVitals, options);
  assert.equal(badVitalsRes.valid, false);
  assert.match(badVitalsRes.error ?? '', /SpO2 out of range/i);
});

test('verifyCborCardPayload enforces key revocation timestamps', async () => {
  const { publicJwk, signPayload } = await generateSigningFixture('revoked-kid');
  const signedAtMs = Date.now() - 2 * 60 * 60 * 1000;
  const bytes = await signPayload({ timestamp: Math.floor(signedAtMs / 1000), kid: 'revoked-kid' });

  // Revoked BEFORE signing -> reject
  const rejected = await verifyCborCardPayload(bytes, {
    getJwks: async () => ({ keys: [publicJwk], revokedAt: { 'revoked-kid': signedAtMs - 60_000 } }),
    checkRevoked: async () => true,
  });
  assert.equal(rejected.valid, false);
  assert.match(rejected.error ?? '', /revoked/i);

  // Revoked AFTER signing -> accept
  const accepted = await verifyCborCardPayload(bytes, {
    getJwks: async () => ({ keys: [publicJwk], revokedAt: { 'revoked-kid': signedAtMs + 60_000 } }),
    checkRevoked: async () => true,
  });
  assert.equal(accepted.valid, true, accepted.error);
});

test('calculateNews2Score and getNews2Tier match backend news2Engine thresholds', () => {
  const base = { spo2: 98, hr: 72, temp: 36.8, bpSys: 120, bpDia: 80, rr: 16, acvpu: 'A', o2Therapy: false };
  const normal = calculateNews2Score(base as never);
  assert.equal(normal, 0);
  assert.equal(getNews2Tier(normal), 'GREEN');

  // Borderline/intermediate bands aligned with news2Engine.ts
  assert.equal(calculateNews2Score({ ...base, spo2: 95 } as never), 1);
  assert.equal(calculateNews2Score({ ...base, spo2: 93 } as never), 2);
  assert.equal(calculateNews2Score({ ...base, temp: 39.2 } as never), 2);
  assert.equal(calculateNews2Score({ ...base, hr: 95 } as never), 1);
  assert.equal(calculateNews2Score({ ...base, bpSys: 105 } as never), 1);
  assert.equal(calculateNews2Score({ ...base, rr: 10 } as never), 1);

  // Confusion scores 3 and escalates to RED via single-parameter rule
  const confusedVitals = { ...base, acvpu: 'C' } as never;
  const confused = calculateNews2Score(confusedVitals);
  assert.equal(confused, 3);
  assert.equal(getNews2Tier(confused, true), 'RED');
  assert.equal(getNews2Tier(confusedVitals), 'RED');

  // Aggregate 5-6 without single-param 3 => YELLOW; >= 7 => RED
  const yellowVitals = { ...base, spo2: 95, hr: 115, temp: 39.2 } as never;
  const yellow = calculateNews2Score(yellowVitals);
  assert.equal(yellow, 5);
  assert.equal(getNews2Tier(yellow), 'YELLOW');
  assert.equal(getNews2Tier(yellowVitals), 'YELLOW');

  const critical = calculateNews2Score({
    spo2: 89, hr: 135, temp: 39.4, bpSys: 85, bpDia: 55, rr: 27, acvpu: 'U', o2Therapy: true,
  } as never);
  assert.equal(critical, 19);
  assert.equal(getNews2Tier(critical), 'RED');
});

test('resolveCardScanAction routes valid patient cards and reports invalid/missing IDs', () => {
  const baseValid: VerificationResult = {
    valid: true,
    verifiedAt: Date.now(),
    keyId: 'esp32-kid-1',
    payload: {
      patient_uid: '  pat/001 2  ',
      vitals: { spo2: 98, hr: 72, temp: 36.8, bp_sys: 120, bp_dia: 80, rr: 16, acvpu: 'A', o2_therapy: false },
      timestamp: Math.floor(Date.now() / 1000),
      kid: 'esp32-kid-1',
      sig: new Uint8Array(64),
    },
  };

  assert.deepEqual(resolveCardScanAction(baseValid), {
    kind: 'navigate',
    path: '/doctor/patients/pat%2F001%202',
  });

  assert.deepEqual(
    resolveCardScanAction({ valid: false, payload: null, verifiedAt: Date.now(), keyId: '', error: 'Revoked key' }),
    { kind: 'error', message: 'Revoked key' },
  );

  assert.deepEqual(
    resolveCardScanAction({ valid: false, payload: null, verifiedAt: Date.now(), keyId: '' }),
    { kind: 'error', message: 'Card verification failed' },
  );

  assert.deepEqual(
    resolveCardScanAction({
      ...baseValid,
      payload: { ...baseValid.payload!, patient_uid: '   ' },
    }),
    { kind: 'error', message: 'Card verified but no patient ID found on card' },
  );
});
