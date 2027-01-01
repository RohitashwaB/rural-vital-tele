import { decode, encode } from 'cbor-x';
import { getCachedJWKS, isKeyRevoked } from './offlineJwksCache';

import type { Vitals } from '@/types';

export interface CborVitals {
  spo2: number;
  hr: number;
  temp: number;
  bp_sys: number;
  bp_dia: number;
  rr: number;
  acvpu: 'A' | 'C' | 'V' | 'P' | 'U';
  o2_therapy: boolean;
}

export interface CBORPayload {
  patient_uid: string;
  vitals: CborVitals;
  timestamp: number;
  kid: string;
  sig: Uint8Array;
}

export interface VerificationResult {
  valid: boolean;
  payload: CBORPayload | null;
  verifiedAt: number;
  keyId: string;
  error?: string;
}

export interface VitalsWithSQI extends CborVitals {
  sqi: {
    spo2: number;
    hr: number;
    temp: number;
    bp: number;
    rr: number;
  };
}

function extractPublicKey(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['verify']
  );
}

/**
 * Reconstructs the EXACT unsigned CBOR byte sequence that was signed by the ESP32.
 * The ESP32 signs the CBOR map WITHOUT the 'sig' field. We must CBOR-encode
 * the remaining fields in the same deterministic order to verify the signature.
 */
function reconstructUnsignedCborBytes(payload: CBORPayload): Uint8Array {
  const unsignedPayload = payload;
  // Sort keys for deterministic CBOR encoding (matches ESP32's map key order)
  // ESP32 typically encodes map keys in insertion order: patient_uid, vitals, timestamp, kid
  const orderedPayload = {
    patient_uid: unsignedPayload.patient_uid,
    vitals: unsignedPayload.vitals,
    timestamp: unsignedPayload.timestamp,
    kid: unsignedPayload.kid,
  };
  return encode(orderedPayload);
}

async function verifySignature(
  publicKey: CryptoKey,
  signature: Uint8Array,
  data: Uint8Array
): Promise<boolean> {
  return crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    publicKey,
    signature,
    data
  );
}

function validateVitalsRanges(vitals: CBORPayload['vitals']): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (vitals.spo2 < 0 || vitals.spo2 > 100) errors.push('SpO2 out of range (0-100)');
  if (vitals.hr < 30 || vitals.hr > 250) errors.push('HR out of range (30-250)');
  if (vitals.temp < 30.0 || vitals.temp > 45.0) errors.push('Temperature out of range (30-45°C)');
  if (vitals.bp_sys < 50 || vitals.bp_sys > 300) errors.push('BP Sys out of range (50-300)');
  if (vitals.bp_dia < 30 || vitals.bp_dia > 200) errors.push('BP Dia out of range (30-200)');
  if (vitals.rr < 0 || vitals.rr > 60) errors.push('RR out of range (0-60)');
  if (!['A', 'C', 'V', 'P', 'U'].includes(vitals.acvpu)) errors.push('Invalid ACVPU value');

  return { valid: errors.length === 0, errors };
}

export const DEFAULT_MAX_CARD_AGE_MS = 48 * 60 * 60 * 1000;

export interface VerifyCardOptions {
  maxAgeMs?: number;
  getJwks?: () => Promise<{ keys: JsonWebKey[]; revokedAt?: Record<string, number> } | null>;
  checkRevoked?: (kid: string) => Promise<boolean>;
}

function validateTimestamp(
  timestamp: number,
  maxAgeMs: number = DEFAULT_MAX_CARD_AGE_MS
): { valid: boolean; error?: string } {
  const now = Date.now();
  const oldestAllowed = now - maxAgeMs;
  const oneHourFuture = now + 60 * 60 * 1000;

  if (timestamp < oldestAllowed) {
    return { valid: false, error: `Timestamp too old: ${new Date(timestamp).toISOString()}` };
  }
  if (timestamp > oneHourFuture) {
    return { valid: false, error: `Timestamp in future: ${new Date(timestamp).toISOString()}` };
  }
  return { valid: true };
}

export async function verifyCborCardPayload(
  cborBytes: Uint8Array,
  options: VerifyCardOptions = {}
): Promise<VerificationResult> {
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_CARD_AGE_MS;
  const loadJwks = options.getJwks ?? getCachedJWKS;
  const checkRevoked = options.checkRevoked ?? isKeyRevoked;
  let payload: CBORPayload;

  try {
    const decoded = decode(cborBytes) as {
      patient_uid: string;
      vitals: {
        spo2: number;
        hr: number;
        temp: number;
        bp_sys: number;
        bp_dia: number;
        rr: number;
        acvpu: 'A' | 'C' | 'V' | 'P' | 'U';
        o2_therapy: boolean;
      };
      timestamp: number;
      kid: string;
      sig: Uint8Array | number[];
    };
    // Handle both array-of-numbers and Uint8Array from cbor-x
    const sigValue = decoded.sig;
    let sig: Uint8Array;
    if (sigValue instanceof Uint8Array) {
      sig = sigValue;
    } else if (Array.isArray(sigValue)) {
      sig = new Uint8Array(sigValue);
    } else {
      throw new Error('Signature field is not a byte string or array');
    }

    payload = {
      patient_uid: decoded.patient_uid,
      vitals: {
        spo2: decoded.vitals.spo2,
        hr: decoded.vitals.hr,
        temp: decoded.vitals.temp,
        bp_sys: decoded.vitals.bp_sys,
        bp_dia: decoded.vitals.bp_dia,
        rr: decoded.vitals.rr,
        acvpu: decoded.vitals.acvpu,
        o2_therapy: decoded.vitals.o2_therapy,
      },
      timestamp: decoded.timestamp,
      kid: decoded.kid,
      sig,
    };
  } catch (e) {
    return {
      valid: false,
      payload: null,
      verifiedAt: Date.now(),
      keyId: '',
      error: `CBOR decode failed: ${e instanceof Error ? e.message : 'Unknown error'}`,
    };
  }

  if (!payload.patient_uid || !payload.kid || !payload.sig || payload.sig.length !== 64) {
    return {
      valid: false,
      payload: null,
      verifiedAt: Date.now(),
      keyId: payload.kid ?? '',
      error: 'Invalid payload structure: missing required fields or signature not 64 bytes',
    };
  }

  const vitalsValidation = validateVitalsRanges(payload.vitals);
  if (!vitalsValidation.valid) {
    return {
      valid: false,
      payload: null,
      verifiedAt: Date.now(),
      keyId: payload.kid,
      error: `Vitals validation failed: ${vitalsValidation.errors.join(', ')}`,
    };
  }

  // Payload timestamp is Unix seconds from DS3231 RTC; convert to ms for comparison
  const payloadTimestampMs = payload.timestamp * 1000;
  const timestampValidation = validateTimestamp(payloadTimestampMs, maxAgeMs);
  if (!timestampValidation.valid) {
    return {
      valid: false,
      payload: null,
      verifiedAt: Date.now(),
      keyId: payload.kid,
      error: timestampValidation.error,
    };
  }

  // Check key revocation: reject if key was revoked BEFORE or AT the payload signing time
  const revoked = await checkRevoked(payload.kid);
  if (revoked) {
    // isKeyRevoked only returns boolean; we need to compare timestamps
    // Fetch full JWKS to get revocation timestamp
    const jwks = await loadJwks();
    const revokedAt = jwks?.revokedAt?.[payload.kid];
    if (revokedAt === undefined || revokedAt <= payloadTimestampMs) {
      const revokedLabel =
        revokedAt !== undefined ? new Date(revokedAt).toISOString() : 'unknown time';
      return {
        valid: false,
        payload: null,
        verifiedAt: Date.now(),
        keyId: payload.kid,
        error: `Key ${payload.kid} was revoked at ${revokedLabel} (payload signed at ${new Date(payloadTimestampMs).toISOString()})`,
      };
    }
  }

  const jwks = await loadJwks();
  if (!jwks) {
    return {
      valid: false,
      payload: null,
      verifiedAt: Date.now(),
      keyId: payload.kid,
      error: 'JWKS not cached. Online verification required.',
    };
  }

  const key = jwks.keys.find((k) => (k as { kid?: string })['kid'] === payload.kid);
  if (!key) {
    return {
      valid: false,
      payload: null,
      verifiedAt: Date.now(),
      keyId: payload.kid,
      error: `Key ID ${payload.kid} not found in cached JWKS`,
    };
  }

  try {
    const publicKey = await extractPublicKey(key);
    // Verify against the EXACT CBOR bytes (without sig) that ESP32 signed
    const dataToVerify = reconstructUnsignedCborBytes(payload);
    const isValid = await verifySignature(publicKey, payload.sig, dataToVerify);

    return {
      valid: isValid,
      payload: isValid ? payload : null,
      verifiedAt: Date.now(),
      keyId: payload.kid,
      error: isValid ? undefined : 'ECDSA P-256 signature verification failed',
    };
  } catch (e) {
    return {
      valid: false,
      payload: null,
      verifiedAt: Date.now(),
      keyId: payload.kid,
      error: `Crypto operation failed: ${e instanceof Error ? e.message : 'Unknown error'}`,
    };
  }
}

function getNews2Subscores(vitals: Vitals): number[] {
  const spo2 = vitals.spo2 ?? vitals.spo2_pct;
  const hr = vitals.hr ?? vitals.heart_rate_bpm;
  const temp = vitals.temp ?? vitals.body_temp_c;
  const bpSys = vitals.bpSys ?? vitals.systolic_bp_mmhg;
  const rr = vitals.rr ?? 0;
  const acvpu = vitals.acvpu ?? 'A';
  const o2Therapy = vitals.o2Therapy ?? false;

  // SpO₂: ≤91 (3), 92-93 (2), 94-95 (1), ≥96 (0)
  const spo2Score = spo2 <= 91 ? 3 : spo2 <= 93 ? 2 : spo2 <= 95 ? 1 : 0;

  // HR: ≤40 (3), 41-50 (1), 51-90 (0), 91-110 (1), 111-130 (2), ≥131 (3)
  const hrScore =
    hr <= 40 ? 3 : hr <= 50 ? 1 : hr <= 90 ? 0 : hr <= 110 ? 1 : hr <= 130 ? 2 : 3;

  // Temp: ≤35.0 (3), 35.1-36.0 (1), 36.1-38.0 (0), 38.1-39.0 (1), ≥39.1 (2)
  const tempScore =
    temp <= 35.0 ? 3 : temp <= 36.0 ? 1 : temp <= 38.0 ? 0 : temp <= 39.0 ? 1 : 2;

  // BP Sys: ≤90 (3), 91-100 (2), 101-110 (1), 111-219 (0), ≥220 (3)
  const bpSysScore =
    bpSys <= 90 ? 3 : bpSys <= 100 ? 2 : bpSys <= 110 ? 1 : bpSys <= 219 ? 0 : 3;

  // RR: ≤8 (3), 9-11 (1), 12-20 (0), 21-24 (2), ≥25 (3)
  const rrScore = rr <= 8 ? 3 : rr <= 11 ? 1 : rr <= 20 ? 0 : rr <= 24 ? 2 : 3;

  // ACVPU: A (0), any non-alert state C/V/P/U (3)
  const acvpuScore = acvpu !== 'A' ? 3 : 0;

  // Supplemental O₂: Yes (2), No (0)
  const o2Score = o2Therapy ? 2 : 0;

  return [spo2Score, hrScore, tempScore, bpSysScore, rrScore, acvpuScore, o2Score];
}

/**
 * NEWS2 scoring aligned with Backend/src/app/utils/news2Engine.ts:
 * - Score >= 7 or any single parameter score === 3 => RED
 * - Score 5-6 => YELLOW
 * - Score 0-4 => GREEN
 */
export function calculateNews2Score(vitals: Vitals): number {
  return getNews2Subscores(vitals).reduce((sum, s) => sum + s, 0);
}

export function getNews2Tier(
  scoreOrVitals: number | Vitals,
  hasSingleParamScore3 = false,
): 'RED' | 'YELLOW' | 'GREEN' {
  if (typeof scoreOrVitals !== 'number') {
    const subscores = getNews2Subscores(scoreOrVitals);
    const total = subscores.reduce((sum, s) => sum + s, 0);
    const anyCritical = subscores.some((s) => s >= 3);
    if (total >= 7 || anyCritical) return 'RED';
    if (total >= 5) return 'YELLOW';
    return 'GREEN';
  }
  if (scoreOrVitals >= 7 || hasSingleParamScore3) return 'RED';
  if (scoreOrVitals >= 5) return 'YELLOW';
  return 'GREEN';
}

export type CardScanAction =
  | { kind: 'navigate'; path: string }
  | { kind: 'error'; message: string };

export function resolveCardScanAction(result: VerificationResult): CardScanAction {
  if (!result.valid) {
    return { kind: 'error', message: result.error || 'Card verification failed' };
  }
  const patientId = result.payload?.patient_uid?.trim();
  if (!patientId) {
    return { kind: 'error', message: 'Card verified but no patient ID found on card' };
  }
  return { kind: 'navigate', path: `/doctor/patients/${encodeURIComponent(patientId)}` };
}

export function getNews2Color(tier: 'RED' | 'YELLOW' | 'GREEN'): string {
  switch (tier) {
    case 'RED': return 'var(--news2-red)';
    case 'YELLOW': return 'var(--news2-yellow)';
    case 'GREEN': return 'var(--news2-green)';
  }
}