/* eslint-disable no-console */
import 'dotenv/config';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { WebSocket } from 'ws';
import { encode } from 'cborg';
import { PrismaClient } from '../src/generated/prisma/client';

const BASE_URL = process.env.CONTRACT_BASE_URL ?? 'http://127.0.0.1:4100';
const WS_URL = BASE_URL.replace(/^http/, 'ws');
const RUN_ID = crypto.randomBytes(3).toString('hex').toUpperCase();
const PREFIX = `CONTRACT_${RUN_ID}`;
const prisma = new PrismaClient();

interface ApiResult<T> {
  status: number;
  json: T;
}

interface AuthData {
  accessToken: string;
  refreshToken: string;
  access_token: string;
  refresh_token: string;
  role: string;
  accessTokenExpiresIn: number;
  user: { userId: string; role: string; facilityId: string | null };
}

interface Facility {
  facilityId: string;
  tierLevel: string;
}

interface Ruleset {
  rulesetId: string;
  versionTag: string;
}

interface Patient {
  patientId: string;
}

interface SyncItem {
  uuid: string;
  encounterId: string;
  status: string;
  reason?: string;
  referralId?: string | null;
}

interface BatchResponse {
  accepted: SyncItem[];
  duplicate: SyncItem[];
  rejected: SyncItem[];
  retry: SyncItem[];
  counts: { accepted: number; duplicate: number; rejected: number; retry: number };
  results: SyncItem[];
}

interface PullResponse {
  next_cursor: string;
  cursors: Record<string, string>;
  referrals: Array<{ referral_id: string; effective_tier: string }>;
  revoked_devices: Array<{ device_id: string; status: string; revoked_at: string | null }>;
  latest_ruleset: { ruleset_id: string; version_tag: string } | null;
  drug_formulary: Array<{ drug_id: string }>;
  encounters: Array<Record<string, unknown>>;
}

interface Referral {
  referralId: string;
  encounterId: string;
  effectiveTier: string;
  status: string;
}

const checks: Array<{ name: string; pass: boolean; detail?: string }> = [];

function assert(name: string, pass: boolean, detail?: unknown): void {
  checks.push({ name, pass, ...(detail === undefined ? {} : { detail: String(detail) }) });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ` :: ${String(detail).slice(0, 180)}`}`);
}

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required for contract verification`);
  return value;
}

async function req<T>(method: string, path: string, token?: string, body?: unknown): Promise<ApiResult<T>> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: (text ? JSON.parse(text) : {}) as T };
}

function derSignatureToRaw(der: Buffer): Buffer {
  let offset = 0;
  if (der[offset] !== 0x30) throw new Error('Signature is not a DER sequence');
  offset += 1;
  let length = der[offset]!;
  offset += 1;
  if (length & 0x80) {
    const bytes = length & 0x7f;
    length = 0;
    for (let index = 0; index < bytes; index += 1) length = (length << 8) | der[offset + index]!;
    offset += bytes;
  }

  const readInteger = (): Buffer => {
    if (der[offset] !== 0x02) throw new Error('Expected DER INTEGER');
    offset += 1;
    let integerLength = der[offset]!;
    offset += 1;
    let value = der.subarray(offset, offset + integerLength);
    offset += integerLength;
    while (value.length > 32 && value[0] === 0) value = value.subarray(1);
    if (value.length > 32) throw new Error('ECDSA integer exceeds 32 bytes');
    return Buffer.concat([Buffer.alloc(32 - value.length), value]);
  };

  const r = readInteger();
  const s = readInteger();
  return Buffer.concat([r, s]);
}

interface EncounterInput {
  patientId: string;
  facilityId: string;
  chwUserId: string;
  rulesetId: string;
  deviceId: string;
  privateKey: crypto.KeyObject;
  tier: 'GREEN' | 'YELLOW' | 'RED';
  encounterId?: string;
  padding?: string;
}

function buildEncounter(input: EncounterInput): {
  encounterId: string;
  cbor: Buffer;
  signatureRaw: Buffer;
  envelope: { uuid: string; cbor_b64: string; sig_b64: string };
  payload: Record<string, unknown>;
} {
  const encounterId = input.encounterId ?? crypto.randomUUID();
  const recordedAt = new Date();
  const tier = {
    GREEN: { rr: 16, spo2: 98, o2: false, acvpu: 'ALERT', sbp: 118, hr: 72, temp: 36.7, score: 0 },
    YELLOW: { rr: 22, spo2: 94, o2: false, acvpu: 'ALERT', sbp: 105, hr: 95, temp: 38.5, score: 6 },
    RED: { rr: 26, spo2: 90, o2: true, acvpu: 'CONFUSION', sbp: 85, hr: 135, temp: 39.5, score: 19 },
  }[input.tier];

  const payload = {
    encounter_id: encounterId,
    patient_id: input.patientId,
    card_id: null,
    device_id: input.deviceId,
    facility_id: input.facilityId,
    chw_user_id: input.chwUserId,
    ruleset_id: input.rulesetId,
    recorded_at_rtc: recordedAt.toISOString(),
    vitals: {
      spo2_pct: tier.spo2,
      heart_rate_bpm: tier.hr,
      body_temp_c: tier.temp,
      systolic_bp_mmhg: tier.sbp,
      diastolic_bp_mmhg: 70,
      bp_source: 'BLE_GATT_0x1810',
      signal_quality_idx: 90,
      measured_at: recordedAt.toISOString(),
    },
    news2_inputs: {
      respiratory_rate_bpm: tier.rr,
      supplemental_oxygen: tier.o2,
      consciousness_acvpu: tier.acvpu,
    },
    news2_total_score: tier.score,
    triage_tier: input.tier,
    ...(input.padding ? { padding: input.padding } : {}),
  };

  const cbor = Buffer.from(encode(payload));
  const der = crypto.sign('sha256', cbor, { key: input.privateKey, dsaEncoding: 'der' });
  const signatureRaw = derSignatureToRaw(der);
  if (signatureRaw.length !== 64) throw new Error('DER conversion did not yield 64 bytes');

  return {
    encounterId,
    cbor,
    signatureRaw,
    envelope: {
      uuid: encounterId,
      cbor_b64: cbor.toString('base64'),
      sig_b64: signatureRaw.toString('base64'),
    },
    payload,
  };
}

async function main(): Promise<void> {
  const startedAt = new Date();

  const adminLogin = await req<{ data: AuthData }>('POST', '/api/v1/auth/login', undefined, {
    username: 'admin',
    password: requireEnv('SEED_ADMIN_PASSWORD'),
    device_fingerprint: `${PREFIX}_ADMIN`,
  });
  const doctorLogin = await req<{ data: AuthData }>('POST', '/api/v1/auth/login', undefined, {
    username: 'dr.rahman',
    password: requireEnv('SEED_DOCTOR_PASSWORD'),
    device_fingerprint: `${PREFIX}_DOCTOR`,
  });
  const caregiverLogin = await req<{ data: AuthData }>('POST', '/api/v1/auth/login', undefined, {
    username: 'chw.hasina',
    password: requireEnv('SEED_CHW_PASSWORD'),
    device_fingerprint: `${PREFIX}_CHW`,
  });
  const patientLogin = await req<{ data: AuthData }>('POST', '/api/v1/auth/login', undefined, {
    username: 'patient.demo',
    password: requireEnv('SEED_PATIENT_PASSWORD'),
    device_fingerprint: `${PREFIX}_PATIENT`,
  });

  assert(
    'auth login (admin/doctor/caregiver/patient) accepts username and returns snake_case tokens',
    [adminLogin, doctorLogin, caregiverLogin, patientLogin].every(
      (result) =>
        result.status === 200 &&
        Boolean(result.json.data.access_token) &&
        Boolean(result.json.data.refresh_token) &&
        Boolean(result.json.data.role),
    ),
  );
  const admin = adminLogin.json.data;
  const doctor = doctorLogin.json.data;
  const caregiver = caregiverLogin.json.data;

  const facilities = (
    await req<{ data: Facility[] }>('GET', '/api/v1/facilities', caregiver.accessToken)
  ).json.data;
  const village = facilities.find((facility) => facility.tierLevel === 'VILLAGE_CC');
  const uhc = facilities.find((facility) => facility.tierLevel === 'UPAZILA_UHC');
  if (!village || !uhc) throw new Error('seed facilities missing');
  const ruleset = (
    await req<{ data: Ruleset }>('GET', '/api/v1/triage/ruleset', caregiver.accessToken)
  ).json.data;

  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const enroll = await req<{ data: { deviceId: string } }>('POST', '/api/v1/devices', admin.accessToken, {
    hardware_serial: `${PREFIX}_ESP32`,
    assigned_facility_id: village.facilityId,
    assigned_chw_id: caregiver.user.userId,
    public_key_pem: publicKey.export({ format: 'pem', type: 'spki' }).toString(),
    firmware_version: 'contract-1.0',
  });
  assert('device enrollment', enroll.status === 201, enroll.status);
  const deviceId = enroll.json.data.deviceId;

  const patientId = crypto.randomUUID();
  const patientBody = {
    patient_id: patientId,
    full_name: `${PREFIX}_PATIENT`,
    date_of_birth: '1988-02-02',
    sex: 'FEMALE',
    phone_e164: `+88016${String(crypto.randomInt(1_000_000, 9_999_999))}`,
    village_name: 'Char Rajibpur',
    upazila: 'Char Rajibpur',
    sms_consent: false,
    phone_ownership: 'NONE',
    sms_language: 'EN',
    card: {
      nfc_uid_hex: crypto.randomBytes(8).toString('hex').toUpperCase(),
      qr_serial_code: `${PREFIX}_QR`,
    },
  };
  const firstPatient = await req<{ data: Patient }>('POST', '/api/v1/patients', caregiver.accessToken, patientBody);
  const secondPatient = await req<{ data: Patient }>('POST', '/api/v1/patients', caregiver.accessToken, patientBody);
  assert(
    'patient UUIDv4 upsert is idempotent',
    firstPatient.status === 201 &&
      secondPatient.status === 201 &&
      firstPatient.json.data.patientId === patientId &&
      secondPatient.json.data.patientId === patientId,
    `${firstPatient.status}/${secondPatient.status}`,
  );

  const base = {
    patientId,
    facilityId: village.facilityId,
    chwUserId: caregiver.user.userId,
    rulesetId: ruleset.rulesetId,
    deviceId,
    privateKey,
  };

  const red = buildEncounter({ ...base, tier: 'RED' });
  const yellow = buildEncounter({ ...base, tier: 'YELLOW' });
  const green = buildEncounter({ ...base, tier: 'GREEN' });

  const tamperedSource = buildEncounter({ ...base, tier: 'RED', padding: 'x'.repeat(64) });
  const tamperedCbor = Buffer.from(tamperedSource.cbor);
  tamperedCbor[tamperedCbor.length - 1] = tamperedCbor[tamperedCbor.length - 1]! ^ 0x01;
  const tamperedEnvelope = {
    uuid: tamperedSource.encounterId,
    cbor_b64: tamperedCbor.toString('base64'),
    sig_b64: tamperedSource.signatureRaw.toString('base64'),
  };

  const mixed = await req<{ data: BatchResponse }>('POST', '/api/v1/sync/push', caregiver.accessToken, {
    encounters: [red.envelope, red.envelope, tamperedEnvelope],
  });
  assert(
    'sync push accepts System-5 aliases {uuid, cbor_b64, sig_b64}',
    mixed.status === 200 && mixed.json.data.accepted.length === 1,
    mixed.status,
  );
  assert(
    'duplicate uuid returned in duplicate[]',
    mixed.json.data.duplicate.length === 1 &&
      mixed.json.data.duplicate[0]?.uuid === red.encounterId,
    mixed.json.data.duplicate,
  );
  assert(
    'tampered CBOR rejected with INVALID_ECDSA_SIG',
    mixed.json.data.rejected.some(
      (item) => item.uuid === tamperedSource.encounterId && item.reason === 'INVALID_ECDSA_SIG',
    ),
    mixed.json.data.rejected,
  );

  const yellowPush = await req<{ data: BatchResponse }>('POST', '/api/v1/sync/push', caregiver.accessToken, {
    encounters: [yellow.envelope],
  });
  const greenPush = await req<{ data: BatchResponse }>('POST', '/api/v1/sync/push', caregiver.accessToken, {
    encounters: [green.envelope],
  });
  assert('yellow and green encounters accepted', yellowPush.json.data.counts.accepted === 1 && greenPush.json.data.counts.accepted === 1);

  const manualReferral = await req<{ data: Referral }>('POST', '/api/v1/referrals', caregiver.accessToken, {
    encounter_id: green.encounterId,
    reason: 'Manual contract referral',
  });
  assert('POST /referrals manual creation', manualReferral.status === 201, manualReferral.status);

  const wsAlerts: Array<Record<string, unknown> & { receivedAt: number; event?: string }> = [];
  const socket = new WebSocket(
    `${WS_URL}/ws/alerts/${uhc.facilityId}?token=${encodeURIComponent(doctor.accessToken)}`,
  );
  socket.on('message', (data) => {
    try {
      const message = JSON.parse(String(data)) as Record<string, unknown>;
      if (message.event === 'NEW_RED_REFERRAL') {
        wsAlerts.push({ ...message, receivedAt: performance.now() });
      }
    } catch {
      // ignore
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 500));

  const wsEncounter = buildEncounter({ ...base, tier: 'RED' });
  const wsStart = performance.now();
  const wsPush = await req<{ data: BatchResponse }>('POST', '/api/v1/sync/push', caregiver.accessToken, {
    encounters: [wsEncounter.envelope],
  });
  assert('WS RED encounter accepted', wsPush.json.data.counts.accepted === 1);

  await new Promise((resolve) => setTimeout(resolve, 300));
  const alert = wsAlerts.find((message) => message.encounterId === wsEncounter.encounterId);
  const alertLatency = alert ? alert.receivedAt - wsStart : Infinity;
  socket.close();
  assert(
    'WS /ws/alerts/:facility_id NEW_RED_REFERRAL < 200 ms',
    Boolean(alert) &&
      alertLatency < 200 &&
      typeof alert?.referral_id === 'string' &&
      alert?.patient_id === patientId &&
      alert?.news2_score === 19,
    `latency=${Number.isFinite(alertLatency) ? alertLatency.toFixed(1) : 'none'}ms`,
  );

  const cardLookup = await req<{ data: Array<Patient & { encounters: unknown[] }> }>(
    'GET',
    `/api/v1/patients?cardUid=${encodeURIComponent(patientBody.card.qr_serial_code)}`,
    caregiver.accessToken,
  );
  assert(
    'NFC/QR card lookup returns patient + encounter history',
    cardLookup.status === 200 &&
      cardLookup.json.data[0]?.patientId === patientId &&
      (cardLookup.json.data[0]?.encounters.length ?? 0) >= 1,
    cardLookup.json.data[0]?.encounters.length,
  );

  const referrerQueue = await req<{ data: Referral[] }>(
    'GET',
    `/api/v1/referrals?facility=${uhc.facilityId}&status=OPEN`,
    doctor.accessToken,
  );
  const tiers = referrerQueue.json.data.map((referral) => referral.effectiveTier);
  const redIndex = tiers.indexOf('RED');
  const yellowIndex = tiers.indexOf('YELLOW');
  const greenIndex = tiers.indexOf('GREEN');
  assert(
    'referral queue ordered RED -> YELLOW -> GREEN',
    redIndex >= 0 && (yellowIndex === -1 || redIndex < yellowIndex) &&
      (greenIndex === -1 || (yellowIndex !== -1 && yellowIndex < greenIndex)),
    tiers,
  );

  const redReferral = referrerQueue.json.data.find((referral) => referral.effectiveTier === 'RED');
  if (!redReferral) throw new Error('RED referral missing from doctor queue');

  const assign = await req<{ data: Referral }>('PATCH', `/api/v1/referrals/${redReferral.referralId}`, doctor.accessToken, {
    action: 'ASSIGN',
    assigned_doctor_id: doctor.user.userId,
  });
  const override = await req<{ data: Referral }>('PATCH', `/api/v1/referrals/${redReferral.referralId}`, doctor.accessToken, {
    action: 'OVERRIDE_TIER',
    effective_tier: 'YELLOW',
    override_reason: 'Contract resolution: stabilized after oxygen',
  });
  assert(
    'PATCH referral assign + override with reason',
    assign.status === 200 && override.status === 200 && override.json.data.effectiveTier === 'YELLOW',
  );

  await new Promise((resolve) => setTimeout(resolve, 250));
  const auditCount = await prisma.clinicalAuditLog.count({
    where: { target_record_id: redReferral.referralId },
  });
  assert('referral resolution written to clinical_audit_logs', auditCount > 0, auditCount);

  const drug = (
    await req<{ data: Array<{ drugId: string }> }>('GET', '/api/v1/formulary?search=Paracetamol', doctor.accessToken)
  ).json.data[0];
  const prescription = await req<{ data: { prescriptionId: string; prescriptionCode: string } }>(
    'POST',
    '/api/v1/prescriptions',
    doctor.accessToken,
    {
      encounter_id: red.encounterId,
      diagnosis: { icd10_code: 'J18', diagnosis_title: `${PREFIX}_PNEUMONIA` },
      items: [{ drug_id: drug?.drugId, duration_days: 5 }],
      valid_days: 7,
    },
  );
  assert('prescription resolution', prescription.status === 201, prescription.status);

  const revoke = await req('POST', `/api/v1/devices/${deviceId}/revoke`, admin.accessToken, {
    reason: 'Contract revocation test',
  });
  assert('device revocation', revoke.status === 200);

  const revokedPush = buildEncounter({ ...base, tier: 'RED' });
  const revokedBatch = await req<{ data: BatchResponse }>('POST', '/api/v1/sync/push', caregiver.accessToken, {
    encounters: [revokedPush.envelope],
  });
  assert(
    'post-revocation encounter rejected with REVOKED_DEVICE',
    revokedBatch.json.data.rejected.some(
      (item) => item.uuid === revokedPush.encounterId && item.reason === 'REVOKED_DEVICE',
    ),
    revokedBatch.json.data.rejected,
  );

  const jwks = await req<{ keys: Array<Record<string, unknown>>; revoked_kids: string[] }>(
    'GET',
    '/.well-known/jwks.json',
  );
  const revokedKey = jwks.json.keys.find((key) => key.kid === deviceId);
  assert(
    'JWKS lists revoked device with status/revoked_at and P-256 coordinates',
    revokedKey?.status === 'REVOKED' &&
      typeof revokedKey?.revoked_at === 'string' &&
      revokedKey?.crv === 'P-256' &&
      typeof revokedKey?.x === 'string' &&
      typeof revokedKey?.y === 'string',
    revokedKey,
  );

  const pull = await req<{ data: PullResponse }>('GET', '/api/v1/sync/pull?since=0&limit=100', caregiver.accessToken);
  assert(
    'delta pull returns System-5 keys and revoked device',
    pull.status === 200 &&
      typeof pull.json.data.next_cursor === 'string' &&
      Boolean(pull.json.data.cursors) &&
      pull.json.data.revoked_devices.some((device) => device.device_id === deviceId) &&
      pull.json.data.latest_ruleset?.ruleset_id === ruleset.rulesetId &&
      pull.json.data.drug_formulary.length > 0,
    pull.status,
  );
  assert(
    'delta pull excludes CBOR/signature blobs',
    pull.json.data.encounters.every(
      (encounter) => !('cbor_payload_b64' in encounter) && !('ecdsa_sig_raw_hex' in encounter),
    ),
  );

  const rejectionCount = await prisma.gatewayRejection.count({
    where: { encounter_uuid: { in: [tamperedSource.encounterId, revokedPush.encounterId] } },
  });
  assert('gateway_rejections persisted for tamper and revocation', rejectionCount >= 2, rejectionCount);

  const refresh = await req<{ data: AuthData }>('POST', '/api/v1/auth/refresh', undefined, {
    refresh_token: admin.refresh_token,
    device_fingerprint: `${PREFIX}_ADMIN`,
  });
  assert(
    'refresh returns wire-format aliases',
    refresh.status === 200 && Boolean(refresh.json.data.access_token) && Boolean(refresh.json.data.role),
  );

  // Cleanup CONTRACT_ rows and benchmark-created audit/sync artifacts.
  const contractPatients = await prisma.patient.findMany({
    where: { full_name: { startsWith: 'CONTRACT_' } },
    select: { patient_id: true },
  });
  const patientIds = contractPatients.map((row) => row.patient_id);
  const userIds = [admin.user.userId, doctor.user.userId, caregiver.user.userId];

  await prisma.$transaction([
    prisma.smsDispatchLog.deleteMany({ where: { OR: [{ patient_id: { in: patientIds } }, { queued_at: { gte: startedAt } }] } }),
    prisma.prescription.deleteMany({ where: { patient_id: { in: patientIds } } }),
    prisma.diagnosis.deleteMany({ where: { patient_id: { in: patientIds } } }),
    prisma.referral.deleteMany({ where: { patient_id: { in: patientIds } } }),
    prisma.encounter.deleteMany({ where: { patient_id: { in: patientIds } } }),
    prisma.patient.deleteMany({ where: { patient_id: { in: patientIds } } }),
    prisma.edgeDevice.deleteMany({ where: { hardware_serial: { startsWith: 'CONTRACT_' } } }),
    prisma.syncBatch.deleteMany({ where: { synced_at: { gte: startedAt } } }),
    prisma.gatewayRejection.deleteMany({ where: { rejected_at: { gte: startedAt } } }),
    prisma.clinicalAuditLog.deleteMany({ where: { occurred_at: { gte: startedAt }, actor_user_id: { in: userIds } } }),
    prisma.refreshToken.deleteMany({ where: { created_at: { gte: startedAt }, user_id: { in: userIds } } }),
  ]);

  const leftovers = await prisma.patient.count({ where: { full_name: { startsWith: 'CONTRACT_' } } });
  assert('CONTRACT_ cleanup', leftovers === 0, leftovers);

  const failures = checks.filter((check) => !check.pass);
  console.log('\nCONTRACT MATRIX');
  console.log(`checks=${checks.length} passed=${checks.length - failures.length} failed=${failures.length}`);
  for (const failure of failures) {
    console.log(`FAILED: ${failure.name}${failure.detail ? ` :: ${failure.detail}` : ''}`);
  }

  await prisma.$disconnect();
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch(async (error) => {
  console.error('contract verification failed:', error);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
