import crypto from 'node:crypto';
import { decode } from 'cborg';
import { AppError } from './AppError';

const P256_COORDINATE_BYTES = 32;
const RAW_SIGNATURE_BYTES = 64;

export function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function decodeCborPayload<T = unknown>(payloadBase64: string): { value: T; raw: Buffer } {
  if (!payloadBase64 || typeof payloadBase64 !== 'string') {
    throw new AppError(400, 'cbor_payload_b64 is required');
  }

  let raw: Buffer;
  try {
    raw = Buffer.from(payloadBase64, 'base64');
  } catch {
    throw new AppError(400, 'cbor_payload_b64 is not valid base64');
  }

  if (raw.length === 0) {
    throw new AppError(400, 'cbor_payload_b64 decoded to an empty payload');
  }

  try {
    const value = decode(raw) as T;
    return { value, raw };
  } catch {
    throw new AppError(400, 'Unable to decode CBOR payload');
  }
}

function encodeDerInteger(value: Buffer): Buffer {
  let start = 0;
  while (start < value.length - 1 && value[start] === 0) start += 1;
  let body = value.subarray(start);
  if (body.length === 0) body = Buffer.from([0]);
  if ((body[0]! & 0x80) !== 0) {
    body = Buffer.concat([Buffer.from([0x00]), body]);
  }
  return Buffer.concat([Buffer.from([0x02, body.length]), body]);
}

/**
 * Converts the 64-byte raw `r || s` ECDSA signature produced by mbedTLS /
 * ESP32 micro-ecc into the DER-encoded form expected by Node's crypto API.
 */
function rawEcdsaSignatureToDer(signatureHex: string): Buffer {
  const normalized = signatureHex.startsWith('0x') ? signatureHex.slice(2) : signatureHex;

  if (!/^[0-9a-fA-F]+$/.test(normalized)) {
    throw new AppError(400, 'ecdsa_sig_raw_hex must be hexadecimal');
  }

  const raw = Buffer.from(normalized, 'hex');
  if (raw.length !== RAW_SIGNATURE_BYTES) {
    throw new AppError(
      400,
      `ecdsa_sig_raw_hex must be ${RAW_SIGNATURE_BYTES} bytes (raw r||s), received ${raw.length}`,
    );
  }

  const r = raw.subarray(0, P256_COORDINATE_BYTES);
  const s = raw.subarray(P256_COORDINATE_BYTES, RAW_SIGNATURE_BYTES);
  const body = Buffer.concat([encodeDerInteger(r), encodeDerInteger(s)]);

  return Buffer.concat([Buffer.from([0x30, body.length]), body]);
}

interface VerifyEcdsaInput {
  payload: Buffer;
  signatureRawHex: string;
  publicKeyPem: string;
}

/**
 * Verifies an ECDSA P-256 signature over SHA-256(payload). Tries the standard
 * sign-then-hash flow first and falls back to pre-hashed digest verification,
 * because some secure elements expose sign(digest) semantics.
 */
export function verifyEcdsaP256Signature(input: VerifyEcdsaInput): boolean {
  let publicKey: crypto.KeyObject;
  try {
    publicKey = crypto.createPublicKey(input.publicKeyPem);
  } catch {
    throw new AppError(400, 'Device public key is not a valid PEM key');
  }

  if (publicKey.asymmetricKeyType !== 'ec') {
    throw new AppError(400, 'Device public key must be an EC key');
  }

  const curve = publicKey.asymmetricKeyDetails?.namedCurve;
  if (curve && curve !== 'prime256v1' && curve !== 'secp256r1') {
    throw new AppError(400, `Device public key must use the P-256 curve, got ${curve}`);
  }

  const derSignature = rawEcdsaSignatureToDer(input.signatureRawHex);

  try {
    if (crypto.verify('sha256', input.payload, { key: publicKey, dsaEncoding: 'der' }, derSignature)) {
      return true;
    }
  } catch {
    // Continue to the pre-hashed fallback.
  }

  try {
    const digest = crypto.createHash('sha256').update(input.payload).digest();
    return crypto.verify(null, digest, { key: publicKey, dsaEncoding: 'der' }, derSignature);
  } catch {
    return false;
  }
}

export interface PublicJwk {
  kty: string;
  crv: string;
  x: string;
  y: string;
  kid: string;
  use: 'sig';
  alg: 'ES256';
  status?: 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
  revoked_at?: string | null;
  serial?: string;
}

/**
 * Validates that a PEM is an ECDSA P-256 public key and exports its JWK
 * representation for the public JWKS endpoint.
 */
export function pemToPublicJwk(publicKeyPem: string, kid: string): { jwk: PublicJwk; pem: string } {
  let key: crypto.KeyObject;
  try {
    key = crypto.createPublicKey(publicKeyPem);
  } catch {
    throw new AppError(400, 'public_key_pem is not a valid PEM public key');
  }

  if (key.asymmetricKeyType !== 'ec') {
    throw new AppError(400, 'Edge devices must use an ECDSA (EC) public key');
  }

  const curve = key.asymmetricKeyDetails?.namedCurve;
  if (curve && curve !== 'prime256v1' && curve !== 'secp256r1') {
    throw new AppError(400, 'Edge devices must use the P-256 (prime256v1) curve');
  }

  const exported = key.export({ format: 'jwk' }) as crypto.JsonWebKey;
  if (!exported.x || !exported.y || exported.crv !== 'P-256') {
    throw new AppError(400, 'Unable to export a P-256 JWK from the supplied public key');
  }

  const pem = key.export({ format: 'pem', type: 'spki' }).toString();

  return {
    pem,
    jwk: {
      kty: 'EC',
      crv: 'P-256',
      x: exported.x,
      y: exported.y,
      kid,
      use: 'sig',
      alg: 'ES256',
    },
  };
}
