import crypto from 'node:crypto';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../utils/AppError';
import { pemToPublicJwk, type PublicJwk } from '../../utils/ecdsaVerifier';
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

export async function enrollDevice(input: EnrollDeviceInput): Promise<DeviceView> {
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
  const [activeDevices, revokedDevices] = await Promise.all([
    prisma.edgeDevice.findMany({
      where: { status: 'ACTIVE' },
      select: {
        device_id: true,
        public_key_jwk: true,
        public_key_pem: true,
      },
    }),
    prisma.edgeDevice.findMany({
      where: { status: 'REVOKED' },
      select: { device_id: true },
    }),
  ]);

  const keys: PublicJwk[] = [];

  for (const device of activeDevices) {
    const stored = (device.public_key_jwk ?? {}) as Record<string, unknown>;
    if (typeof stored.x === 'string' && typeof stored.y === 'string') {
      keys.push({
        kty: 'EC',
        crv: 'P-256',
        x: stored.x,
        y: stored.y,
        kid: device.device_id,
        use: 'sig',
        alg: 'ES256',
      });
      continue;
    }

    try {
      const { jwk } = pemToPublicJwk(device.public_key_pem, device.device_id);
      keys.push(jwk);
    } catch (error) {
      console.error('[jwks] skipping malformed device key', device.device_id, error);
    }
  }

  return {
    keys,
    revoked_kids: revokedDevices.map((device) => device.device_id),
  };
}
