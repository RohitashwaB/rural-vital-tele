import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'node:test';
import { encode as cborEncode } from 'cborg';
import { prisma } from '../src/app/lib/prisma';
import { redis } from '../src/app/lib/redis';
import { wsManager } from '../src/app/lib/websocket';
import { pushEncounters, pullDelta } from '../src/app/module/sync/sync.service';
import { listReferrals, updateReferral } from '../src/app/module/referral/referral.service';
import { updateReferralValidation } from '../src/app/module/referral/referral.validation';
import { listPrescriptions } from '../src/app/module/prescription/prescription.service';
import { processSmsLog } from '../src/app/utils/smsGateway';
import type { AuthenticatedUser } from '../src/app/middleware/checkAuth';

const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const PUBLIC_PEM = publicKey.export({ format: 'pem', type: 'spki' }).toString();

const FAC_A = '00000000-0000-4000-8000-00000000000a';
const FAC_UHC = '00000000-0000-4000-8000-00000000000b';
const CHW_A = '00000000-0000-4000-8000-0000000000a1';
const CHW_B = '00000000-0000-4000-8000-0000000000b1';
const DOC_A = '00000000-0000-4000-8000-0000000000d2';
const DEV_ID = '00000000-0000-4000-8000-0000000000d1';
const RULESET_ID = '00000000-0000-4000-8000-0000000000r1'.replace('r', '1');
const REF_ID = '00000000-0000-4000-8000-0000000000e1';
const PAT_WALKIN = '00000000-0000-4000-8000-0000000000p1'.replace('p', '2');
const PAT_EXISTING = '00000000-0000-4000-8000-0000000000p2'.replace('p', '3');

function makeActor(overrides: Partial<AuthenticatedUser>): AuthenticatedUser {
  return {
    userId: CHW_A,
    role: 'CAREGIVER',
    facilityId: FAC_A,
    username: 'chw.a',
    fullName: 'CHW A',
    ...overrides,
  };
}

function buildSignedEncounterItem(overrides: {
  encounterId: string;
  patientId?: string;
  chwUserId?: string;
  facilityId?: string;
  phone?: string;
  news2TotalScore?: number;
  triageTier?: 'GREEN' | 'YELLOW' | 'RED';
  spo2?: number;
}) {
  const nowIso = new Date().toISOString();
  const payload = {
    encounter_id: overrides.encounterId,
    patient_id: overrides.patientId ?? PAT_WALKIN,
    card_id: null,
    device_id: DEV_ID,
    facility_id: overrides.facilityId ?? FAC_A,
    chw_user_id: overrides.chwUserId ?? CHW_A,
    ruleset_id: RULESET_ID,
    recorded_at_rtc: nowIso,
    vitals: {
      spo2_pct: overrides.spo2 ?? 98,
      heart_rate_bpm: 76,
      body_temp_c: 36.8,
      systolic_bp_mmhg: 120,
      diastolic_bp_mmhg: 80,
      bp_source: 'MANUAL_CUFF_ENTRY',
      signal_quality_idx: 95,
      measured_at: nowIso,
    },
    news2_inputs: {
      respiratory_rate_bpm: 16,
      supplemental_oxygen: false,
      consciousness_acvpu: 'ALERT',
    },
    news2_total_score: overrides.news2TotalScore ?? 0,
    triage_tier: overrides.triageTier ?? 'GREEN',
    patient_name: 'Walk In Patient',
    patient_phone: overrides.phone ?? '+8801711112222',
  };
  const raw = Buffer.from(cborEncode(payload));
  const sha = crypto.createHash('sha256').update(raw).digest('hex');
  const sig = crypto.sign('sha256', raw, { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('hex');
  return {
    encounter_id: overrides.encounterId,
    device_id: DEV_ID,
    cbor_payload_b64: raw.toString('base64'),
    payload_sha256_hex: sha,
    ecdsa_sig_raw_hex: sig,
    recorded_at_rtc: new Date(nowIso),
    ruleset_id: RULESET_ID,
  };
}

function stubRedisOffline() {
  const origConnect = redis.connect;
  (redis as { connect: unknown }).connect = async () => {
    throw new Error('redis offline in unit test');
  };
  return () => {
    redis.connect = origConnect;
  };
}

test('pushEncounters rejects SCORE_MISMATCH before creating walk-in patient and never links by phone_e164', async () => {
  const restoreRedis = stubRedisOffline();
  const origDeviceFind = prisma.edgeDevice.findUnique;
  const origEncFind = prisma.encounter.findUnique;
  const origRulesetFind = prisma.triageRuleset.findFirst;
  const origPatientFindUnique = prisma.patient.findUnique;
  const origPatientFindFirst = prisma.patient.findFirst;
  const origPatientCreate = prisma.patient.create;
  const origRejCreate = prisma.gatewayRejection.create;
  const origBatchCreate = prisma.syncBatch.create;
  const origTx = prisma.$transaction;

  let phoneLookupCalled = false;
  let txCalled = false;
  let patientCreateCalled = false;
  let batchRecorded = false;

  (prisma.edgeDevice as { findUnique: unknown }).findUnique = async () => ({
    device_id: DEV_ID,
    assigned_facility_id: FAC_A,
    assigned_chw_id: null,
    public_key_pem: PUBLIC_PEM,
    status: 'ACTIVE',
    revoked_at: null,
  });
  (prisma.encounter as { findUnique: unknown }).findUnique = async () => null;
  (prisma.triageRuleset as { findFirst: unknown }).findFirst = async () => ({
    ruleset_id: RULESET_ID,
    thresholds_jsonb: { redScoreThreshold: 7, yellowScoreThreshold: 5, singleParamRed: true },
  });
  (prisma.patient as { findUnique: unknown }).findUnique = async () => null;
  (prisma.patient as { findFirst: unknown }).findFirst = async () => {
    phoneLookupCalled = true;
    return { patient_id: PAT_EXISTING, phone_e164: '+8801711112222' };
  };
  (prisma.patient as { create: unknown }).create = async () => {
    patientCreateCalled = true;
    throw new Error('must not create outside transaction');
  };
  (prisma.gatewayRejection as { create: unknown }).create = async () => ({});
  (prisma.syncBatch as { create: unknown }).create = async () => {
    batchRecorded = true;
    return { batch_id: 'batch-1' };
  };
  (prisma as { $transaction: unknown }).$transaction = async () => {
    txCalled = true;
    throw new Error('must not enter transaction on SCORE_MISMATCH');
  };

  try {
    const item = buildSignedEncounterItem({
      encounterId: '00000000-0000-4000-8000-000000000101',
      news2TotalScore: 9,
      triageTier: 'RED',
      spo2: 98,
    });
    const res = await pushEncounters({ client_device_uuid: DEV_ID, encounters: [item] }, makeActor({}));
    assert.equal(res.counts.rejected, 1);
    assert.equal(res.rejected[0]?.reason, 'SCORE_MISMATCH');
    assert.equal(phoneLookupCalled, false, 'must never cross-link walk-in by phone_e164');
    assert.equal(patientCreateCalled, false, 'must never create walk-in patient outside $transaction');
    assert.equal(txCalled, false, 'must reject SCORE_MISMATCH before entering $transaction');
    assert.equal(batchRecorded, true);
  } finally {
    restoreRedis();
    prisma.edgeDevice.findUnique = origDeviceFind;
    prisma.encounter.findUnique = origEncFind;
    prisma.triageRuleset.findFirst = origRulesetFind;
    prisma.patient.findUnique = origPatientFindUnique;
    prisma.patient.findFirst = origPatientFindFirst;
    prisma.patient.create = origPatientCreate;
    prisma.gatewayRejection.create = origRejCreate;
    prisma.syncBatch.create = origBatchCreate;
    prisma.$transaction = origTx;
  }
});

test('pushEncounters isolates auth mismatch per item and emits patient.patient_id on RED alert', async () => {
  const restoreRedis = stubRedisOffline();
  const origDeviceFind = prisma.edgeDevice.findUnique;
  const origEncFind = prisma.encounter.findUnique;
  const origRulesetFind = prisma.triageRuleset.findFirst;
  const origPatientFindUnique = prisma.patient.findUnique;
  const origFacilityFindUnique = prisma.facility.findUnique;
  const origFacilityFindMany = prisma.facility.findMany;
  const origRejCreate = prisma.gatewayRejection.create;
  const origBatchCreate = prisma.syncBatch.create;
  const origTx = prisma.$transaction;
  const origSmsTemplateFind = prisma.smsTemplate.findFirst;
  const origBroadcast = wsManager.broadcastTriageAlert;

  const broadcastedPatientIds: string[] = [];
  let batchRecord: Record<string, unknown> | null = null;
  let createdWalkInInTx = false;
  let capturedTxOptions: unknown;

  (prisma.edgeDevice as { findUnique: unknown }).findUnique = async () => ({
    device_id: DEV_ID,
    assigned_facility_id: FAC_A,
    assigned_chw_id: null,
    public_key_pem: PUBLIC_PEM,
    status: 'ACTIVE',
    revoked_at: null,
  });
  (prisma.encounter as { findUnique: unknown }).findUnique = async () => null;
  (prisma.triageRuleset as { findFirst: unknown }).findFirst = async () => ({
    ruleset_id: RULESET_ID,
    thresholds_jsonb: { redScoreThreshold: 7, yellowScoreThreshold: 5, singleParamRed: true },
  });
  (prisma.patient as { findUnique: unknown }).findUnique = async () => null;
  (prisma.facility as { findUnique: unknown }).findUnique = async () => ({
    facility_id: FAC_A,
    tier_level: 'VILLAGE_CC',
    upazila: 'Char Rajibpur',
    district: 'Kurigram',
  });
  (prisma.facility as { findMany: unknown }).findMany = async () => [];
  (prisma.gatewayRejection as { create: unknown }).create = async () => ({});
  (prisma.smsTemplate as { findFirst: unknown }).findFirst = async () => null;
  (prisma.syncBatch as { create: unknown }).create = async (args: { data: Record<string, unknown> }) => {
    batchRecord = args.data;
    return { batch_id: 'batch-2' };
  };
  (wsManager as { broadcastTriageAlert: unknown }).broadcastTriageAlert = (
    _fac: string,
    alert: { patientId: string },
  ) => {
    broadcastedPatientIds.push(alert.patientId);
  };
  (prisma as { $transaction: unknown }).$transaction = async (
    fn: (tx: Record<string, unknown>) => Promise<unknown>,
    opts?: unknown,
  ) => {
    capturedTxOptions = opts;
    const tx = {
      patient: {
        count: async () => 5,
        create: async (args: { data: { patient_id: string } }) => {
          createdWalkInInTx = true;
          return {
            patient_id: PAT_EXISTING,
            phone_e164: '+8801711112222',
            sms_language: 'BN',
            sms_consent: false,
            phone_ownership: 'PERSONAL',
          };
        },
      },
      encounter: {
        create: async (args: { data: { encounter_id: string; signature_verified: boolean } }) => {
          assert.equal(args.data.signature_verified, true);
          return { encounter_id: args.data.encounter_id };
        },
      },
      referral: {
        create: async () => ({ referral_id: REF_ID, to_facility_id: FAC_UHC }),
      },
      smsDispatchLog: {
        create: async (args: { data: { language: string } }) => {
          assert.equal(args.data.language, 'BN');
          return { sms_log_id: 'sms-1', delivery_status: 'BLOCKED_NO_CONSENT' };
        },
      },
    };
    return fn(tx);
  };

  try {
    const badAuthItem = buildSignedEncounterItem({
      encounterId: '00000000-0000-4000-8000-000000000201',
      chwUserId: CHW_B,
      news2TotalScore: 0,
      triageTier: 'GREEN',
    });
    const validRedItem = buildSignedEncounterItem({
      encounterId: '00000000-0000-4000-8000-000000000202',
      patientId: PAT_WALKIN,
      spo2: 90,
      news2TotalScore: 3,
      triageTier: 'RED',
    });
    const res = await pushEncounters(
      { client_device_uuid: DEV_ID, encounters: [badAuthItem, validRedItem] },
      makeActor({}),
    );
    assert.equal(res.counts.accepted, 1);
    assert.equal(res.counts.rejected, 1);
    assert.equal(res.rejected[0]?.reason, 'INVALID_PAYLOAD');
    assert.equal(createdWalkInInTx, true, 'walk-in patient must be created inside $transaction');
    assert.deepEqual(capturedTxOptions, { maxWait: 10000, timeout: 15000 });
    assert.ok(batchRecord, 'SyncBatch must be recorded even when one item fails auth');
    assert.ok(
      broadcastedPatientIds.includes(PAT_EXISTING),
      'RED alert must emit resolved patient.patient_id',
    );
    assert.equal(broadcastedPatientIds.includes(PAT_WALKIN), false);
  } finally {
    restoreRedis();
    prisma.edgeDevice.findUnique = origDeviceFind;
    prisma.encounter.findUnique = origEncFind;
    prisma.triageRuleset.findFirst = origRulesetFind;
    prisma.patient.findUnique = origPatientFindUnique;
    prisma.facility.findUnique = origFacilityFindUnique;
    prisma.facility.findMany = origFacilityFindMany;
    prisma.gatewayRejection.create = origRejCreate;
    prisma.syncBatch.create = origBatchCreate;
    prisma.$transaction = origTx;
    prisma.smsTemplate.findFirst = origSmsTemplateFind;
    wsManager.broadcastTriageAlert = origBroadcast;
  }
});

test('pullDelta requires per-entity cursors when since > 0 and uses min cursor across tables', async () => {
  const actor = makeActor({});
  await assert.rejects(
    () => pullDelta({ since: 5n, limit: 10 }, actor),
    (err: { statusCode?: number }) => err.statusCode === 422,
  );

  const origPatient = prisma.patient.findMany;
  const origCard = prisma.patientCard.findMany;
  const origEncounter = prisma.encounter.findMany;
  const origReferral = prisma.referral.findMany;
  const origPrescription = prisma.prescription.findMany;
  const origDevice = prisma.edgeDevice.findMany;
  const origRuleset = prisma.triageRuleset.findFirst;
  const origFormulary = prisma.drugFormulary.findMany;
  const origFacility = prisma.facility.findUnique;

  (prisma.patient as { findMany: unknown }).findMany = async () => [{ sync_seq: 50n }];
  (prisma.patientCard as { findMany: unknown }).findMany = async () => [{ sync_seq: 20n }];
  (prisma.encounter as { findMany: unknown }).findMany = async () => [{ sync_seq: 80n }];
  (prisma.referral as { findMany: unknown }).findMany = async () => [{ sync_seq: 30n }];
  (prisma.prescription as { findMany: unknown }).findMany = async () => [{ sync_seq: 4n }];
  (prisma.edgeDevice as { findMany: unknown }).findMany = async () => [];
  (prisma.triageRuleset as { findFirst: unknown }).findFirst = async () => null;
  (prisma.drugFormulary as { findMany: unknown }).findMany = async () => [];
  (prisma.facility as { findUnique: unknown }).findUnique = async () => ({ facility_id: FAC_A, name: 'CC' });

  try {
    const res = await pullDelta(
      {
        since: 1n,
        sincePatients: 0n,
        sinceCards: 0n,
        sinceEncounters: 0n,
        sinceReferrals: 0n,
        sincePrescriptions: 0n,
        limit: 100,
      },
      actor,
    );
    assert.equal(res.next_cursor, '4');
    assert.deepEqual(res.cursors, {
      patients: '50',
      cards: '20',
      encounters: '80',
      referrals: '30',
      prescriptions: '4',
    });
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

test('listReferrals short-circuits null facilityId and sorts/paginates in SQL', async () => {
  const origTx = prisma.$transaction;
  let dbCalled = false;
  (prisma as { $transaction: unknown }).$transaction = async () => {
    dbCalled = true;
    return [[], 0];
  };

  try {
    const empty = await listReferrals(
      { page: 1, limit: 20 },
      makeActor({ role: 'DOCTOR', facilityId: null }),
    );
    assert.deepEqual(empty, { referrals: [], total: 0, page: 1, limit: 20 });
    assert.equal(dbCalled, false, 'must not query Postgres when facilityId is null');

    let capturedArgs: Record<string, unknown> | undefined;
    const origFindMany = prisma.referral.findMany;
    const origCount = prisma.referral.count;
    (prisma.referral as { findMany: unknown }).findMany = async (args: Record<string, unknown>) => {
      capturedArgs = args;
      return [];
    };
    (prisma.referral as { count: unknown }).count = async () => 42;
    (prisma as { $transaction: unknown }).$transaction = async (ops: Promise<unknown>[]) => Promise.all(ops);

    try {
      const res = await listReferrals(
        { page: 2, limit: 15 },
        makeActor({ role: 'DOCTOR', facilityId: FAC_UHC, userId: DOC_A }),
      );
      assert.equal(res.total, 42);
      assert.deepEqual(capturedArgs?.orderBy, [{ effective_tier: 'desc' }, { referred_at: 'asc' }]);
      assert.equal(capturedArgs?.skip, 15);
      assert.equal(capturedArgs?.take, 15);
    } finally {
      prisma.referral.findMany = origFindMany;
      prisma.referral.count = origCount;
    }
  } finally {
    prisma.$transaction = origTx;
  }
});

test('updateReferral ASSIGN uses conditional updateMany optimistic lock and throws 409 on race loss', async () => {
  const origFindUnique = prisma.referral.findUnique;
  const origUserFind = prisma.user.findUnique;
  const origUpdateMany = prisma.referral.updateMany;

  let capturedWhere: Record<string, unknown> | undefined;
  (prisma.referral as { findUnique: unknown }).findUnique = async () => ({
    referral_id: REF_ID,
    to_facility_id: FAC_UHC,
    from_facility_id: FAC_A,
    assigned_doctor_id: null,
    status: 'OPEN',
    seen_at: null,
  });
  (prisma.user as { findUnique: unknown }).findUnique = async () => ({
    user_id: DOC_A,
    role: 'DOCTOR',
    facility_id: FAC_UHC,
    is_active: true,
  });
  (prisma.referral as { updateMany: unknown }).updateMany = async (args: {
    where: Record<string, unknown>;
  }) => {
    capturedWhere = args.where;
    return { count: 0 };
  };

  try {
    await assert.rejects(
      () =>
        updateReferral(
          REF_ID,
          { action: 'ASSIGN', assigned_doctor_id: DOC_A },
          makeActor({ role: 'DOCTOR', facilityId: FAC_UHC, userId: DOC_A }),
        ),
      (err: { statusCode?: number }) => err.statusCode === 409,
    );
    assert.deepEqual(capturedWhere, {
      referral_id: REF_ID,
      assigned_doctor_id: null,
      status: { notIn: ['COMPLETED', 'CANCELLED'] },
    });
  } finally {
    prisma.referral.findUnique = origFindUnique;
    prisma.user.findUnique = origUserFind;
    prisma.referral.updateMany = origUpdateMany;
  }
});

test('updateReferral allows facility-only REASSIGN to OPEN queue and rejects same-facility no-op', async () => {
  const FAC_DIST = '00000000-0000-4000-8000-00000000000c';
  assert.equal(updateReferralValidation.body.safeParse({ action: 'REASSIGN', to_facility_id: FAC_DIST }).success, true);
  assert.equal(updateReferralValidation.body.safeParse({ action: 'REASSIGN' }).success, false);
  assert.equal(updateReferralValidation.body.safeParse({ action: 'ASSIGN', to_facility_id: FAC_DIST }).success, false);

  const origFindUnique = prisma.referral.findUnique;
  const origFacilityFind = prisma.facility.findUnique;
  const origUpdate = prisma.referral.update;

  let capturedData: Record<string, unknown> | undefined;
  const now = new Date('2026-12-30T00:00:00Z');
  (prisma.referral as { findUnique: unknown }).findUnique = async () => ({
    referral_id: REF_ID,
    to_facility_id: FAC_UHC,
    from_facility_id: FAC_A,
    assigned_doctor_id: DOC_A,
    status: 'IN_CONSULTATION',
    seen_at: now,
  });
  (prisma.facility as { findUnique: unknown }).findUnique = async () => ({
    facility_id: FAC_DIST,
  });
  (prisma.referral as { update: unknown }).update = async (args: { data: Record<string, unknown> }) => {
    capturedData = args.data;
    return {
      referral_id: REF_ID,
      encounter_id: '00000000-0000-4000-8000-0000000000f1',
      patient_id: PAT_EXISTING,
      initial_tier: 'RED',
      effective_tier: 'RED',
      override_reason: 'Escalate to district',
      status: 'OPEN',
      referred_at: now,
      seen_at: now,
      resolved_at: null,
      sync_seq: BigInt(1),
      assigned_doctor_id: null,
      encounter: {
        encounter_id: '00000000-0000-4000-8000-0000000000f1',
        news2_total_score: 7,
        triage_tier: 'RED',
        recorded_at_rtc: now,
        signature_verified: true,
        device_id: DEV_ID,
        vitals: null,
        news2: null,
      },
      patient: {
        patient_id: PAT_EXISTING,
        full_name: 'Patient X',
        date_of_birth: new Date('1990-01-01T00:00:00Z'),
        sex: 'FEMALE',
        phone_e164: '+8801700000000',
        village_name: 'Village',
        upazila: 'Upazila',
        sms_consent: false,
        phone_ownership: 'NONE',
        sms_language: 'BN',
      },
      fromFacility: { facility_id: FAC_A, name: 'CC', tier_level: 'VILLAGE_CC' },
      toFacility: { facility_id: FAC_DIST, name: 'District', tier_level: 'DISTRICT_HOSPITAL' },
      doctor: null,
    };
  };

  const actor = makeActor({ role: 'DOCTOR', facilityId: FAC_UHC, userId: DOC_A });
  try {
    await updateReferral(
      REF_ID,
      { action: 'REASSIGN', to_facility_id: FAC_DIST, reason: 'Escalate to district' },
      actor,
    );
    assert.deepEqual(capturedData, {
      assigned_doctor_id: null,
      status: 'OPEN',
      to_facility_id: FAC_DIST,
      override_reason: 'Escalate to district',
    });

    await assert.rejects(
      () => updateReferral(REF_ID, { action: 'REASSIGN', to_facility_id: FAC_UHC }, actor),
      (err: { statusCode?: number }) => err.statusCode === 422,
    );
  } finally {
    prisma.referral.findUnique = origFindUnique;
    prisma.facility.findUnique = origFacilityFind;
    prisma.referral.update = origUpdate;
  }
});

test('listPrescriptions filters DOCTOR by facility_id OR doctor_user_id', async () => {
  const origFindMany = prisma.prescription.findMany;
  const origCount = prisma.prescription.count;
  const origTx = prisma.$transaction;

  let capturedWhere: Record<string, unknown> | undefined;
  (prisma.prescription as { findMany: unknown }).findMany = async (args: {
    where: Record<string, unknown>;
  }) => {
    capturedWhere = args.where;
    return [];
  };
  (prisma.prescription as { count: unknown }).count = async () => 0;
  (prisma as { $transaction: unknown }).$transaction = async (ops: Promise<unknown>[]) => Promise.all(ops);

  try {
    await listPrescriptions(
      { page: 1, limit: 20 },
      makeActor({ role: 'DOCTOR', facilityId: FAC_UHC, userId: DOC_A }),
    );
    assert.deepEqual(capturedWhere, {
      OR: [{ facility_id: FAC_UHC }, { doctor_user_id: DOC_A }],
    });
  } finally {
    prisma.prescription.findMany = origFindMany;
    prisma.prescription.count = origCount;
    prisma.$transaction = origTx;
  }
});

test('processSmsLog uses persisted SmsDispatchLog.language instead of patient.sms_language', async () => {
  const origFindUnique = prisma.smsDispatchLog.findUnique;
  const origUpdateMany = prisma.smsDispatchLog.updateMany;
  const origUpdate = prisma.smsDispatchLog.update;
  const origTemplateFind = prisma.smsTemplate.findFirst;

  let queriedLanguage: string | undefined;
  (prisma.smsDispatchLog as { findUnique: unknown }).findUnique = async () => ({
    sms_log_id: 'sms-lang-1',
    delivery_status: 'QUEUED',
    template_code: 'RX_READY',
    language: 'EN',
    opaque_ref_code: 'RVT-1234ABCD',
    patient: {
      sms_consent: true,
      phone_ownership: 'PERSONAL',
      sms_language: 'BN',
      phone_e164: '+8801711112222',
    },
  });
  (prisma.smsDispatchLog as { updateMany: unknown }).updateMany = async () => ({ count: 1 });
  (prisma.smsDispatchLog as { update: unknown }).update = async () => ({});
  (prisma.smsTemplate as { findFirst: unknown }).findFirst = async (args: {
    where: { language: string };
  }) => {
    queriedLanguage = args.where.language;
    return null;
  };

  try {
    await processSmsLog('sms-lang-1');
    assert.equal(queriedLanguage, 'EN');
  } finally {
    prisma.smsDispatchLog.findUnique = origFindUnique;
    prisma.smsDispatchLog.updateMany = origUpdateMany;
    prisma.smsDispatchLog.update = origUpdate;
    prisma.smsTemplate.findFirst = origTemplateFind;
  }
});
