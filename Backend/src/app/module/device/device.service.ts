import crypto from 'node:crypto';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../utils/AppError';
import {
  decodeCborPayload,
  pemToPublicJwk,
  sha256Hex,
  verifyEcdsaP256Signature,
  type PublicJwk,
} from '../../utils/ecdsaVerifier';
import type { AuthenticatedUser } from '../../middleware/checkAuth';
import type { DeviceView, EnrollDeviceInput, JwksResponse } from './device.interface';

function toDeviceView(device: {
  device_id: string;
  hardware_serial: string;
  assigned_facility_id: string;
  assigned_chw_id: string | null;
  firmware_version: string;
  status: DeviceView['status'];
  enrolled_at: Date;
  revoked_at: Date | null;
  revocation_reason: string | null;
  public_key_jwk: unknown;
}): DeviceView {
  const jwk = (device.public_key_jwk ?? {}) as Record<string, unknown>;
  const thumbprintSource = `${String(jwk.x ?? '')}.${String(jwk.y ?? '')}`;
  const jwkThumbprint = thumbprintSource.length > 1
    ? crypto.createHash('sha256').update(thumbprintSource).digest('hex').slice(0, 32)
    : null;

  return {
    deviceId: device.device_id,
    hardwareSerial: device.hardware_serial,
    assignedFacilityId: device.assigned_facility_id,
    assignedChwId: device.assigned_chw_id,
    firmwareVersion: device.firmware_version,
    status: device.status,
    enrolledAt: device.enrolled_at,
    revokedAt: device.revoked_at,
    revocationReason: device.revocation_reason,
    jwkThumbprint,
  };
}

export async function enrollDevice(input: EnrollDeviceInput, actor: AuthenticatedUser): Promise<DeviceView> {
  const facility = await prisma.facility.findUnique({
    where: { facility_id: input.assigned_facility_id },
  });
  if (!facility || !facility.is_active) throw new AppError(404, 'Assigned facility not found');

  if (input.assigned_chw_id) {
    const chw = await prisma.user.findUnique({ where: { user_id: input.assigned_chw_id } });
    if (!chw || !chw.is_active) throw new AppError(404, 'Assigned CHW not found');
    if (chw.role !== 'CAREGIVER' && chw.role !== 'DOCTOR') {
      throw new AppError(422, 'assigned_chw_id must reference a CAREGIVER or DOCTOR account');
    }
    if (chw.facility_id !== input.assigned_facility_id) {
      throw new AppError(422, 'Assigned CHW does not belong to the selected facility');
    }
  }

  const existing = await prisma.edgeDevice.findUnique({
    where: { hardware_serial: input.hardware_serial },
  });
  if (existing) {
    if (existing.status === 'REVOKED') {
      throw new AppError(403, 'Device is revoked and cannot be re-enrolled');
    }
    if (actor.role !== 'ADMIN') {
      const sameFacility = existing.assigned_facility_id === actor.facilityId;
      const sameChw =
        existing.assigned_chw_id !== null &&
        existing.assigned_chw_id === actor.userId &&
        (!input.assigned_chw_id || input.assigned_chw_id === actor.userId);
      if (existing.status !== 'ACTIVE' || !sameFacility || !sameChw) {
        throw new AppError(403, 'You are not authorized to re-enroll this hardware serial');
      }
    }
    const { jwk, pem } = pemToPublicJwk(input.public_key_pem, existing.device_id);
    const updated = await prisma.edgeDevice.update({
      where: { device_id: existing.device_id },
      data: {
        assigned_facility_id: input.assigned_facility_id,
        assigned_chw_id: input.assigned_chw_id ?? existing.assigned_chw_id,
        public_key_pem: pem,
        public_key_jwk: jwk as unknown as never,
        firmware_version: input.firmware_version,
        status: 'ACTIVE',
      },
    });
    return toDeviceView(updated);
  }

  const deviceId = crypto.randomUUID();
  const { jwk, pem } = pemToPublicJwk(input.public_key_pem, deviceId);

  const device = await prisma.edgeDevice.create({
    data: {
      device_id: deviceId,
      hardware_serial: input.hardware_serial,
      assigned_facility_id: input.assigned_facility_id,
      assigned_chw_id: input.assigned_chw_id ?? null,
      public_key_pem: pem,
      public_key_jwk: jwk as unknown as never,
      firmware_version: input.firmware_version,
      status: 'ACTIVE',
    },
  });

  return toDeviceView(device);
}

export async function revokeDevice(deviceId: string, reason: string): Promise<DeviceView> {
  const device = await prisma.edgeDevice.findUnique({ where: { device_id: deviceId } });
  if (!device) throw new AppError(404, 'Device not found');

  if (device.status === 'REVOKED') {
    return toDeviceView(device);
  }

  const revoked = await prisma.edgeDevice.update({
    where: { device_id: deviceId },
    data: {
      status: 'REVOKED',
      revoked_at: new Date(),
      revocation_reason: reason,
    },
  });

  return toDeviceView(revoked);
}

export async function verifyPayload(input: {
  device_id: string;
  cbor_b64?: string;
  cbor_payload_b64?: string;
  sig_b64?: string;
  sig_hex?: string;
  ecdsa_sig_raw_hex?: string;
  payload_sha256_hex?: string;
}): Promise<{
  valid: boolean;
  digest: string;
  device_status: string;
  revoked_at: string | null;
  reason?: string;
}> {
  const device = await prisma.edgeDevice.findUnique({ where: { device_id: input.device_id } });
  if (!device) throw new AppError(404, 'Device not found');

  const cbor = input.cbor_payload_b64 ?? input.cbor_b64!;
  const signatureHex =
    input.ecdsa_sig_raw_hex ??
    input.sig_hex ??
    (input.sig_b64 ? Buffer.from(input.sig_b64, 'base64').toString('hex') : '');

  let decoded;
  try {
    decoded = decodeCborPayload(cbor);
  } catch (error) {
    return {
      valid: false,
      digest: '',
      device_status: device.status,
      revoked_at: device.revoked_at ? device.revoked_at.toISOString() : null,
      reason: error instanceof Error ? error.message : 'Invalid CBOR',
    };
  }

  const digest = sha256Hex(decoded.raw);
  if (input.payload_sha256_hex && input.payload_sha256_hex.toLowerCase() !== digest) {
    return {
      valid: false,
      digest,
      device_status: device.status,
      revoked_at: device.revoked_at ? device.revoked_at.toISOString() : null,
      reason: 'Payload digest mismatch',
    };
  }

  const valid = verifyEcdsaP256Signature({
    payload: decoded.raw,
    signatureRawHex: signatureHex,
    publicKeyPem: device.public_key_pem,
  });

  return {
    valid,
    digest,
    device_status: device.status,
    revoked_at: device.revoked_at ? device.revoked_at.toISOString() : null,
    ...(valid ? {} : { reason: 'ECDSA P-256 signature verification failed' }),
  };
}

export async function listDevices(query: {
  status?: DeviceView['status'];
  facility_id?: string;
}): Promise<DeviceView[]> {
  const devices = await prisma.edgeDevice.findMany({
    where: {
      ...(query.status ? { status: query.status } : {}),
      ...(query.facility_id ? { assigned_facility_id: query.facility_id } : {}),
    },
    orderBy: { enrolled_at: 'desc' },
  });

  return devices.map(toDeviceView);
}

/**
 * Public JWKS for offline edge verifiers: active P-256 device keys plus an
 * explicit revocation list so previously downloaded kits can drop trust.
 */
export async function getJwks(): Promise<JwksResponse> {
  const devices = await prisma.edgeDevice.findMany({
    select: {
      device_id: true,
      status: true,
      revoked_at: true,
      public_key_jwk: true,
      public_key_pem: true,
    },
    orderBy: { enrolled_at: 'asc' },
  });

  const keys: PublicJwk[] = [];

  for (const device of devices) {
    const stored = (device.public_key_jwk ?? {}) as Record<string, unknown>;
    let coordinates: Pick<PublicJwk, 'kty' | 'crv' | 'x' | 'y'>;

    if (typeof stored.x === 'string' && typeof stored.y === 'string') {
      coordinates = { kty: 'EC', crv: 'P-256', x: stored.x, y: stored.y };
    } else {
      try {
        const { jwk } = pemToPublicJwk(device.public_key_pem, device.device_id);
        coordinates = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
      } catch (error) {
        console.error('[jwks] skipping malformed device key', device.device_id, error);
        continue;
      }
    }

    keys.push({
      ...coordinates,
      kid: device.device_id,
      use: 'sig',
      alg: 'ES256',
      status: device.status,
      revoked_at: device.revoked_at ? device.revoked_at.toISOString() : null,
    });
  }

  return {
    keys,
    revoked_kids: devices
      .filter((device) => device.status === 'REVOKED')
      .map((device) => device.device_id),
  };
}
