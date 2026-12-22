import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'node:test';
import { encode as cborEncode } from 'cborg';
import type { Request, Response } from 'express';
import {
  decodeCborPayload,
  pemToPublicJwk,
  sha256Hex,
  verifyEcdsaP256Signature,
} from '../src/app/utils/ecdsaVerifier';
import { computeNews2, resolveThresholds } from '../src/app/utils/news2Engine';
import {
  analyzeSmsEncoding,
  hashRecipientPhone,
  renderTemplate,
  resolveSmsContent,
} from '../src/app/utils/smsGateway';
import { createLoginRateLimiter } from '../src/app/middleware/rateLimit';
import { resolveReferralTarget } from '../src/app/module/referral/referralTarget';
import { prisma } from '../src/app/lib/prisma';

function derToRaw(der: Buffer): Buffer {
  let offset = 0;
  assert.equal(der[offset], 0x30);
  offset += 2;
  const readInt = (): Buffer => {
    assert.equal(der[offset], 0x02);
    offset += 1;
    const len = der[offset]!;
    offset += 1;
    let val = der.subarray(offset, offset + len);
    offset += len;
    while (val.length > 32 && val[0] === 0) val = val.subarray(1);
    return Buffer.concat([Buffer.alloc(32 - val.length), val]);
  };
  return Buffer.concat([readInt(), readInt()]);
}

test('news2Engine matches golden vectors and boundary values', () => {
  const green = computeNews2({
    respiratory_rate_bpm: 16,
    spo2_pct: 98,
    supplemental_oxygen: false,
    consciousness_acvpu: 'ALERT',
    systolic_bp_mmhg: 120,
    heart_rate_bpm: 70,
    body_temp_c: 36.8,
  });
  assert.equal(green.totalScore, 0);
  assert.equal(green.tier, 'GREEN');

  const yellow = computeNews2({
    respiratory_rate_bpm: 22,
    spo2_pct: 94,
    supplemental_oxygen: false,
    consciousness_acvpu: 'ALERT',
    systolic_bp_mmhg: 105,
    heart_rate_bpm: 95,
    body_temp_c: 38.5,
  });
  assert.equal(yellow.totalScore, 6);
  assert.equal(yellow.tier, 'YELLOW');

  const red = computeNews2({
    respiratory_rate_bpm: 26,
    spo2_pct: 90,
    supplemental_oxygen: true,
    consciousness_acvpu: 'PAIN',
    systolic_bp_mmhg: 85,
    heart_rate_bpm: 135,
    body_temp_c: 39.5,
  });
  assert.equal(red.totalScore, 19);
  assert.equal(red.tier, 'RED');

  // Single parameter score 3 escalates to RED even when total < 7.
  const singleCritical = computeNews2({
    respiratory_rate_bpm: 16,
    spo2_pct: 91,
    supplemental_oxygen: false,
    consciousness_acvpu: 'ALERT',
    systolic_bp_mmhg: 120,
    heart_rate_bpm: 70,
    body_temp_c: 36.8,
  });
  assert.equal(singleCritical.totalScore, 3);
  assert.equal(singleCritical.tier, 'RED');

  // Disabling singleParamRed keeps score 3 as GREEN.
  const custom = computeNews2(
    {
      respiratory_rate_bpm: 16,
      spo2_pct: 91,
      supplemental_oxygen: false,
      consciousness_acvpu: 'ALERT',
      systolic_bp_mmhg: 120,
      heart_rate_bpm: 70,
      body_temp_c: 36.8,
    },
    resolveThresholds({ redScoreThreshold: 7, yellowScoreThreshold: 5, singleParamRed: false }),
  );
  assert.equal(custom.tier, 'GREEN');

  // Reject non-finite vitals.
  assert.throws(() =>
    computeNews2({
      respiratory_rate_bpm: Number.NaN,
      spo2_pct: 98,
      supplemental_oxygen: false,
      consciousness_acvpu: 'ALERT',
      systolic_bp_mmhg: 120,
      heart_rate_bpm: 70,
      body_temp_c: 36.8,
    }),
  );
});

test('ecdsaVerifier validates raw P-256 signatures, detects tampering, and exports JWK', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pubPem = publicKey.export({ format: 'pem', type: 'spki' }).toString();

  const payloadObj = { encounter_id: 'enc-1', spo2_pct: 97 };
  const raw = Buffer.from(cborEncode(payloadObj));
  const b64 = raw.toString('base64');

  const decoded = decodeCborPayload<typeof payloadObj>(b64);
  assert.equal(decoded.value.encounter_id, 'enc-1');
  assert.equal(sha256Hex(decoded.raw), crypto.createHash('sha256').update(raw).digest('hex'));

  // Standard sign-then-hash flow
  const sigRaw = derToRaw(crypto.sign('sha256', raw, { key: privateKey, dsaEncoding: 'der' }));
  assert.equal(
    verifyEcdsaP256Signature({ payload: raw, signatureRawHex: sigRaw.toString('hex'), publicKeyPem: pubPem }),
    true,
  );

  // Tampered payload fails
  const tampered = Buffer.from(raw);
  tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 0xff;
  assert.equal(
    verifyEcdsaP256Signature({ payload: tampered, signatureRawHex: sigRaw.toString('hex'), publicKeyPem: pubPem }),
    false,
  );

  // Pre-hashed digest fallback still verifies
  const digest = crypto.createHash('sha256').update(raw).digest();
  const preHashedSig = derToRaw(crypto.sign(null, digest, { key: privateKey, dsaEncoding: 'der' }));
  assert.equal(
    verifyEcdsaP256Signature({ payload: raw, signatureRawHex: preHashedSig.toString('hex'), publicKeyPem: pubPem }),
    true,
  );

  // JWK export
  const { jwk } = pemToPublicJwk(pubPem, 'dev-kid-1');
  assert.equal(jwk.kty, 'EC');
  assert.equal(jwk.crv, 'P-256');
  assert.equal(jwk.kid, 'dev-kid-1');
  assert.ok(jwk.x && jwk.y);
});

test('smsGateway uses keyed HMAC for phone hashing and enforces encoding/zero-PHI rules', async () => {
  const phone = '+8801712345678';
  const hashed = hashRecipientPhone(phone);
  const unsalted = crypto.createHash('sha256').update(phone).digest('hex');
  assert.equal(hashed.length, 64);
  assert.equal(hashed, hashRecipientPhone(phone));
  assert.notEqual(hashed, unsalted);

  const en = analyzeSmsEncoding('Your medicine is ready. Code: RVT-ABCD1234.');
  assert.equal(en.encoding, 'GSM7_EN');
  assert.equal(en.segmentCount, 1);

  const bn = analyzeSmsEncoding('আপনার ওষুধ প্রস্তুত। কোড: RVT-ABCD1234।');
  assert.equal(bn.encoding, 'UCS2_BN');
  assert.equal(bn.segmentCount, 1);

  assert.equal(renderTemplate('Code: {ref} @ {facility}', { refCode: 'RVT-1234', facilityName: 'UHC' }), 'Code: RVT-1234 @ UHC');

  const origFindFirst = prisma.smsTemplate.findFirst.bind(prisma.smsTemplate);
  (prisma.smsTemplate as unknown as { findFirst: () => Promise<unknown> }).findFirst = async () => ({
    template_id: 'tpl-1',
    body_template: 'Call 01712345678 with code {ref}',
  });
  try {
    await assert.rejects(
      () => resolveSmsContent({ templateCode: 'TEST', language: 'EN', refCode: 'RVT-1234' }),
      /phone or national ID/,
    );
  } finally {
    (prisma.smsTemplate as unknown as { findFirst: typeof origFindFirst }).findFirst = origFindFirst;
  }
});

test('resolveReferralTarget prefers staffed upper-tier facility and validates explicit target', async () => {
  const mockDb = {
    facility: {
      findUnique: async ({ where }: { where: { facility_id: string } }) =>
        where.facility_id === 'fac-active'
          ? { facility_id: 'fac-active', is_active: true }
          : null,
      findMany: async () => [
        { facility_id: 'fac-unstaffed', upazila: 'Char Rajibpur', district: 'Kurigram' },
        { facility_id: 'fac-staffed', upazila: 'Char Rajibpur', district: 'Kurigram' },
      ],
    },
    user: {
      findMany: async () => [{ facility_id: 'fac-staffed' }],
    },
  };

  const target = await resolveReferralTarget(mockDb as never, {
    facility_id: 'fac-vcc',
    tier_level: 'VILLAGE_CC',
    upazila: 'Char Rajibpur',
    district: 'Kurigram',
  });
  assert.deepEqual(target, { facility_id: 'fac-staffed' });

  const explicit = await resolveReferralTarget(
    mockDb as never,
    { facility_id: 'fac-vcc', tier_level: 'VILLAGE_CC', upazila: 'X', district: 'Y' },
    'fac-active',
  );
  assert.deepEqual(explicit, { facility_id: 'fac-active' });

  await assert.rejects(
    () =>
      resolveReferralTarget(
        mockDb as never,
        { facility_id: 'fac-vcc', tier_level: 'VILLAGE_CC', upazila: 'X', district: 'Y' },
        'fac-missing',
      ),
    /Target facility not found/,
  );
});

test('createLoginRateLimiter blocks repeated failures with 429 and resets on success', () => {
  let clock = 1_000_000;
  const limiter = createLoginRateLimiter({
    windowMs: 60_000,
    maxAccountFailures: 5,
    maxIpFailures: 8,
    maxIpRequestsPerMinute: 100,
    now: () => clock,
  });

  const invoke = (ip: string, identifier: string, finishStatus: number) => {
    let status = 200;
    let nextCalled = false;
    const headers: Record<string, string> = {};
    let finishCb: (() => void) | undefined;
    const req = { ip, body: { identifier }, socket: { remoteAddress: ip } } as unknown as Request;
    const res = {
      statusCode: finishStatus,
      setHeader: (k: string, v: string) => {
        headers[k.toLowerCase()] = v;
      },
      status: (code: number) => {
        status = code;
        return res;
      },
      json: () => res,
      on: (event: string, cb: () => void) => {
        if (event === 'finish') finishCb = cb;
      },
    } as unknown as Response;

    limiter(req, res, () => {
      nextCalled = true;
    });
    if (nextCalled) {
      res.statusCode = finishStatus;
      finishCb?.();
    }
    return { nextCalled, status, headers };
  };

  for (let i = 0; i < 5; i += 1) {
    assert.equal(invoke('10.0.0.1', 'chw@test', 401).nextCalled, true);
  }
  const blocked = invoke('10.0.0.1', 'chw@test', 401);
  assert.equal(blocked.nextCalled, false);
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers['retry-after']) >= 1);

  // Successful login for another account resets only that account bucket.
  assert.equal(invoke('10.0.0.1', 'admin@test', 200).nextCalled, true);

  // After window expires, original account is allowed again.
  clock += 61_000;
  assert.equal(invoke('10.0.0.1', 'chw@test', 200).nextCalled, true);
});
