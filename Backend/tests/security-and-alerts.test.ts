import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'node:test';
import { prisma } from '../src/app/lib/prisma';
import { publishRedAlert, redis } from '../src/app/lib/redis';
import { enrollDevice, getJwks } from '../src/app/module/device/device.service';
import type { AuthenticatedUser } from '../src/app/middleware/checkAuth';

const { publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const PUBLIC_PEM = publicKey.export({ format: 'pem', type: 'spki' }).toString();

const FAC_A = '00000000-0000-4000-8000-00000000000a';
const FAC_B = '00000000-0000-4000-8000-00000000000b';
const CHW_A = '00000000-0000-4000-8000-0000000000a1';
const CHW_B = '00000000-0000-4000-8000-0000000000b1';
const DEV_ID = '00000000-0000-4000-8000-0000000000d1';

function actor(overrides: Partial<AuthenticatedUser>): AuthenticatedUser {
  return {
    userId: CHW_A,
    role: 'CAREGIVER',
    facilityId: FAC_A,
    sessionId: 'sess-1',
    ...overrides,
  } as AuthenticatedUser;
}

function existingDevice(overrides: Record<string, unknown> = {}) {
  return {
    device_id: DEV_ID,
    hardware_serial: 'ESP32-TEST-001',
    assigned_facility_id: FAC_A,
    assigned_chw_id: CHW_A,
    public_key_pem: PUBLIC_PEM,
    public_key_jwk: { kty: 'EC', crv: 'P-256', x: 'abc', y: 'def' },
    firmware_version: '1.0.0',
    status: 'ACTIVE',
    enrolled_at: new Date(),
    revoked_at: null,
    revocation_reason: null,
    ...overrides,
  };
}

function stubEnrollment(device: Record<string, unknown>) {
  const origFacility = prisma.facility.findUnique;
  const origUser = prisma.user.findUnique;
  const origDeviceFind = prisma.edgeDevice.findUnique;
  const origDeviceUpdate = prisma.edgeDevice.update;
  let updated = false;

  (prisma.facility as { findUnique: unknown }).findUnique = async ({ where }: { where: { facility_id: string } }) => ({
    facility_id: where.facility_id,
    is_active: true,
  });
  (prisma.user as { findUnique: unknown }).findUnique = async ({ where }: { where: { user_id: string } }) => ({
    user_id: where.user_id,
    is_active: true,
    role: 'CAREGIVER',
    facility_id: where.user_id === CHW_B ? FAC_B : FAC_A,
  });
  (prisma.edgeDevice as { findUnique: unknown }).findUnique = async () => device;
  (prisma.edgeDevice as { update: unknown }).update = async ({ data }: { data: Record<string, unknown> }) => {
    updated = true;
    return { ...device, ...data };
  };

  return {
    wasUpdated: () => updated,
    restore: () => {
      prisma.facility.findUnique = origFacility;
      prisma.user.findUnique = origUser;
      prisma.edgeDevice.findUnique = origDeviceFind;
      prisma.edgeDevice.update = origDeviceUpdate;
    },
  };
}

const baseInput = {
  hardware_serial: 'ESP32-TEST-001',
  assigned_facility_id: FAC_A,
  assigned_chw_id: CHW_A,
  public_key_pem: PUBLIC_PEM,
  firmware_version: '1.0.1',
};

test('enrollDevice rejects cross-facility hijack by non-ADMIN', async () => {
  const stub = stubEnrollment(existingDevice());
  try {
    await assert.rejects(
      () =>
        enrollDevice(
          { ...baseInput, assigned_facility_id: FAC_B, assigned_chw_id: CHW_B },
          actor({ role: 'CAREGIVER', facilityId: FAC_B, userId: CHW_B }),
        ),
      (err: { statusCode?: number }) => err.statusCode === 403,
    );
    assert.equal(stub.wasUpdated(), false);
  } finally {
    stub.restore();
  }
});

test('enrollDevice rejects cross-CHW, unassigned, and SUSPENDED re-enrollment by non-ADMIN', async () => {
  for (const overrides of [
    { assigned_chw_id: '00000000-0000-4000-8000-0000000000a2' },
    { assigned_chw_id: null },
    { status: 'SUSPENDED' },
  ]) {
    const stub = stubEnrollment(existingDevice(overrides));
    try {
      await assert.rejects(
        () => enrollDevice(baseInput, actor({ role: 'DOCTOR', facilityId: FAC_A, userId: CHW_A })),
        (err: { statusCode?: number }) => err.statusCode === 403,
      );
      assert.equal(stub.wasUpdated(), false);
    } finally {
      stub.restore();
    }
  }
});

test('enrollDevice allows same-facility same-CHW ACTIVE re-enrollment and ADMIN re-enrollment', async () => {
  const stubActive = stubEnrollment(existingDevice());
  try {
    const res = await enrollDevice(baseInput, actor({ role: 'CAREGIVER', facilityId: FAC_A, userId: CHW_A }));
    assert.equal(res.deviceId, DEV_ID);
    assert.equal(stubActive.wasUpdated(), true);
  } finally {
    stubActive.restore();
  }

  const stubSuspended = stubEnrollment(existingDevice({ status: 'SUSPENDED' }));
  try {
    const res = await enrollDevice(
      { ...baseInput, assigned_facility_id: FAC_B, assigned_chw_id: CHW_B },
      actor({ role: 'ADMIN', facilityId: null, userId: 'admin-1' }),
    );
    assert.equal(res.status, 'ACTIVE');
    assert.equal(stubSuspended.wasUpdated(), true);
  } finally {
    stubSuspended.restore();
  }
});

test('enrollDevice rejects REVOKED device even for ADMIN', async () => {
  const stub = stubEnrollment(existingDevice({ status: 'REVOKED' }));
  try {
    await assert.rejects(
      () => enrollDevice(baseInput, actor({ role: 'ADMIN', facilityId: null, userId: 'admin-1' })),
      (err: { statusCode?: number }) => err.statusCode === 403,
    );
    assert.equal(stub.wasUpdated(), false);
  } finally {
    stub.restore();
  }
});

test('getJwks omits hardware serial from public keys', async () => {
  const origFindMany = prisma.edgeDevice.findMany;
  (prisma.edgeDevice as { findMany: unknown }).findMany = async (args: { select?: Record<string, boolean> }) => {
    assert.equal(args.select?.hardware_serial, undefined);
    return [existingDevice()];
  };
  try {
    const jwks = await getJwks();
    assert.equal(jwks.keys.length, 1);
    assert.equal('serial' in jwks.keys[0]!, false);
  } finally {
    prisma.edgeDevice.findMany = origFindMany;
  }
});

test('publishRedAlert returns true only when published to >= 1 Redis subscriber', async () => {
  const origStatus = Object.getOwnPropertyDescriptor(redis, 'status');
  const origPublish = redis.publish;
  try {
    Object.defineProperty(redis, 'status', { get: () => 'ready', configurable: true });

    (redis as { publish: unknown }).publish = async () => 1;
    assert.equal(await publishRedAlert({ facilityId: FAC_A }), true);

    (redis as { publish: unknown }).publish = async () => 0;
    assert.equal(await publishRedAlert({ facilityId: FAC_A }), false);

    (redis as { publish: unknown }).publish = async () => {
      throw new Error('redis write failed');
    };
    assert.equal(await publishRedAlert({ facilityId: FAC_A }), false);
  } finally {
    if (origStatus) Object.defineProperty(redis, 'status', origStatus);
    redis.publish = origPublish;
  }
});
