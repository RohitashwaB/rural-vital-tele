import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveCorsOrigins } from '../src/app/config';
import { authorizeWsConnection } from '../src/app/lib/websocket';
import { prisma } from '../src/app/lib/prisma';
import {
  computeDefaultQuantity,
  generatePrescriptionCode,
} from '../src/app/module/prescription/prescription.service';
import { pullDelta } from '../src/app/module/sync/sync.service';
import type { AuthenticatedUser } from '../src/app/middleware/checkAuth';
import type { AccessTokenClaims } from '../src/app/utils/jwt';

const FAC_A = '00000000-0000-4000-8000-00000000000a';
const FAC_B = '00000000-0000-4000-8000-00000000000b';

test('computeDefaultQuantity sums doses per day instead of counting slots', () => {
  assert.equal(computeDefaultQuantity('2+0+2', 5), 20);
  assert.equal(computeDefaultQuantity('1+0+1', 5), 10);
  assert.equal(computeDefaultQuantity('1+1+1', 7), 21);
  assert.equal(computeDefaultQuantity('0+0+0', 5), 5);
  assert.equal(computeDefaultQuantity('PRN', 5), 5);
});

test('generatePrescriptionCode produces 8-hex-char RX codes without collisions', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 100; i += 1) {
    const code = generatePrescriptionCode();
    assert.match(code, /^RX-[0-9A-F]{8}$/);
    seen.add(code);
  }
  assert.equal(seen.size, 100);
});

test('resolveCorsOrigins rejects wildcard or empty origins in production', () => {
  assert.throws(() => resolveCorsOrigins('*', true), /CORS_ORIGINS/);
  assert.throws(() => resolveCorsOrigins('https://a.example, *', true), /CORS_ORIGINS/);
  assert.throws(() => resolveCorsOrigins('', true), /CORS_ORIGINS/);
  assert.deepEqual(resolveCorsOrigins('https://clinic.example.com, https://admin.example.com', true), [
    'https://clinic.example.com',
    'https://admin.example.com',
  ]);
  assert.deepEqual(resolveCorsOrigins('*', false), ['*']);
});

test('pullDelta excludes sms_pin_hash and nid_or_brn_hash via explicit select', async () => {
  const origPatient = prisma.patient.findMany;
  const origCard = prisma.patientCard.findMany;
  const origEncounter = prisma.encounter.findMany;
  const origReferral = prisma.referral.findMany;
  const origPrescription = prisma.prescription.findMany;
  const origDevice = prisma.edgeDevice.findMany;
  const origRuleset = prisma.triageRuleset.findFirst;
  const origFormulary = prisma.drugFormulary.findMany;
  const origFacility = prisma.facility.findUnique;

  let capturedSelect: Record<string, boolean> | undefined;
  (prisma.patient as { findMany: unknown }).findMany = async (args: { select?: Record<string, boolean> }) => {
    capturedSelect = args.select;
    return [];
  };
  (prisma.patientCard as { findMany: unknown }).findMany = async () => [];
  (prisma.encounter as { findMany: unknown }).findMany = async () => [];
  (prisma.referral as { findMany: unknown }).findMany = async () => [];
  (prisma.prescription as { findMany: unknown }).findMany = async () => [];
  (prisma.edgeDevice as { findMany: unknown }).findMany = async () => [];
  (prisma.triageRuleset as { findFirst: unknown }).findFirst = async () => null;
  (prisma.drugFormulary as { findMany: unknown }).findMany = async () => [];
  (prisma.facility as { findUnique: unknown }).findUnique = async () => ({ facility_id: FAC_A, name: 'Test CC' });

  const actor: AuthenticatedUser = {
    userId: '00000000-0000-4000-8000-0000000000a1',
    role: 'CAREGIVER',
    facilityId: FAC_A,
    username: 'chw.test',
    fullName: 'CHW Test',
  };

  try {
    await pullDelta({ since: 0n, limit: 10 }, actor);
    assert.ok(capturedSelect, 'expected explicit select on patient.findMany');
    assert.equal(capturedSelect.sms_pin_hash, undefined);
    assert.equal(capturedSelect.nid_or_brn_hash, undefined);
    assert.equal(capturedSelect.patient_id, true);
    assert.equal(capturedSelect.full_name, true);
  } finally {
    prisma.patient.findMany = origPatient;
    prisma.patientCard.findMany = origCard;
    prisma.encounter.findMany = origEncounter;
    prisma.referral.findMany = origReferral;
    prisma.prescription.findMany = origPrescription;
    prisma.edgeDevice.findMany = origDevice;
    prisma.triageRuleset.findFirst = origRuleset;
    prisma.drugFormulary.findMany = origFormulary;
    prisma.facility.findUnique = origFacility;
  }
});

test('authorizeWsConnection enforces active status and facility scoping', async () => {
  const baseClaims: AccessTokenClaims = {
    sub: 'user-1',
    userId: 'user-1',
    role: 'DOCTOR',
    facilityId: FAC_A,
    username: 'doc.a',
    fullName: 'Dr A',
  };

  // Inactive user rejected
  const inactive = await authorizeWsConnection(baseClaims, FAC_A, async () => ({
    user_id: 'user-1',
    role: 'DOCTOR',
    facility_id: FAC_A,
    is_active: false,
  }));
  assert.deepEqual(inactive, { ok: false, code: 4401, reason: 'Account is inactive' });

  // Non-ADMIN with null facility_id rejected even when requesting a facility
  const nullFacility = await authorizeWsConnection(baseClaims, FAC_A, async () => ({
    user_id: 'user-1',
    role: 'DOCTOR',
    facility_id: null,
    is_active: true,
  }));
  assert.equal(nullFacility.ok, false);
  if (!nullFacility.ok) assert.equal(nullFacility.code, 4403);

  // Non-ADMIN requesting another facility rejected
  const crossFacility = await authorizeWsConnection(baseClaims, FAC_B, async () => ({
    user_id: 'user-1',
    role: 'CAREGIVER',
    facility_id: FAC_A,
    is_active: true,
  }));
  assert.equal(crossFacility.ok, false);
  if (!crossFacility.ok) assert.equal(crossFacility.code, 4403);

  // Non-ADMIN allowed for own facility
  const ownFacility = await authorizeWsConnection(baseClaims, FAC_A, async () => ({
    user_id: 'user-1',
    role: 'DOCTOR',
    facility_id: FAC_A,
    is_active: true,
  }));
  assert.deepEqual(ownFacility, { ok: true, facilityId: FAC_A, role: 'DOCTOR' });

  // ADMIN allowed for any requested facility
  const adminOk = await authorizeWsConnection(
    { ...baseClaims, role: 'ADMIN', facilityId: null },
    FAC_B,
    async () => ({
      user_id: 'admin-1',
      role: 'ADMIN',
      facility_id: null,
      is_active: true,
    }),
  );
  assert.deepEqual(adminOk, { ok: true, facilityId: FAC_B, role: 'ADMIN' });
});
