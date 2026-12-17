import { Prisma } from '../../../generated/prisma/client';
import { prisma } from '../../lib/prisma';
import { config } from '../../config';
import { AppError } from '../../utils/AppError';
import { acquireLock, enqueueSmsDispatch, publishRedAlert, releaseLock } from '../../lib/redis';
import { wsManager } from '../../lib/websocket';
import { decodeCborPayload, sha256Hex, verifyEcdsaP256Signature } from '../../utils/ecdsaVerifier';
import { computeNews2, resolveThresholds, type News2Result } from '../../utils/news2Engine';
import {
  generateOpaqueRefCode,
  hashRecipientPhone,
  maskPhonePreview,
  resolveSmsContent,
} from '../../utils/smsGateway';
import type { AuthenticatedUser } from '../../middleware/checkAuth';
import { encounterPayloadSchema, type EncounterPayloadInput, type ListAuditLogsQueryInput } from './sync.validation';
import type {
  EncounterSyncItem,
  EncounterSyncItemInput,
  PullQuery,
  PullResult,
  RejectionCode,
  SyncItemResult,
  SyncPushInput,
  SyncPushResult,
} from './sync.interface';

const FACILITY_LADDER = [
  'VILLAGE_CC',
  'UNION_SUBCENTRE',
  'UPAZILA_UHC',
  'DISTRICT_HOSPITAL',
] as const;

const MAX_OFFLINE_AGE_MS = 90 * 24 * 60 * 60 * 1000;

class SyncRejection extends Error {
  public readonly code: RejectionCode;
  public readonly deviceId: string | null;

  constructor(code: RejectionCode, message: string, deviceId: string | null = null) {
    super(message);
    this.name = 'SyncRejection';
    this.code = code;
    this.deviceId = deviceId;
  }
}

async function logGatewayRejection(input: {
  deviceId: string | null;
  encounterUuid: string;
  reason: RejectionCode;
  payloadHash: string;
  clientIp?: string;
}): Promise<void> {
  try {
    await prisma.gatewayRejection.create({
      data: {
        device_id: input.deviceId,
        encounter_uuid: input.encounterUuid.slice(0, 64),
        rejection_reason: input.reason,
        raw_payload_hash: input.payloadHash,
        client_ip: input.clientIp ? input.clientIp.slice(0, 64) : null,
      },
    });
  } catch (error) {
    console.error('[sync] failed to persist gateway rejection', error);
  }
}

async function findExistingEncounter(encounterId: string): Promise<{
  encounter_id: string;
  triage_tier: string;
  news2_total_score: number;
  referral: { referral_id: string } | null;
} | null> {
  return prisma.encounter.findUnique({
    where: { encounter_id: encounterId },
    select: {
      encounter_id: true,
      triage_tier: true,
      news2_total_score: true,
      referral: { select: { referral_id: true } },
    },
  });
}

function duplicateResult(existing: {
  encounter_id: string;
  triage_tier: string;
  news2_total_score: number;
  referral: { referral_id: string } | null;
}): SyncItemResult {
  return {
    uuid: existing.encounter_id,
    encounterId: existing.encounter_id,
    status: 'DUPLICATE',
    tier: existing.triage_tier,
    news2TotalScore: existing.news2_total_score,
    referralId: existing.referral?.referral_id ?? null,
    duplicateOf: existing.encounter_id,
  };
}

function ensureConsistency(
  item: EncounterSyncItem,
  payload: EncounterPayloadInput,
  device: {
    device_id: string;
    assigned_facility_id: string;
    assigned_chw_id: string | null;
  },
): void {
  const reject = (message: string): never => {
    throw new SyncRejection('INVALID_PAYLOAD', message, device.device_id);
  };

  if (payload.encounter_id !== item.encounter_id) reject('Payload encounter_id does not match envelope');
  if (payload.device_id !== item.device_id) reject('Payload device_id does not match envelope');
  if (payload.ruleset_id !== item.ruleset_id) reject('Payload ruleset_id does not match envelope');
  if (payload.facility_id !== device.assigned_facility_id) {
    reject('Payload facility_id is not the facility assigned to this device');
  }
  if (device.assigned_chw_id && payload.chw_user_id !== device.assigned_chw_id) {
    reject('Payload chw_user_id is not the CHW assigned to this device');
  }
  if (Math.abs(payload.recorded_at_rtc.getTime() - item.recorded_at_rtc.getTime()) > 1000) {
    reject('Payload recorded_at_rtc does not match the signed envelope timestamp');
  }
}

async function resolveReferralTarget(
  tx: Prisma.TransactionClient,
  fromFacility: {
    facility_id: string;
    tier_level: string;
    upazila: string;
    district: string;
  },
): Promise<{ facility_id: string } | null> {
  const index = FACILITY_LADDER.indexOf(fromFacility.tier_level as (typeof FACILITY_LADDER)[number]);

  let fallback: { facility_id: string } | null = null;

  for (const tier of FACILITY_LADDER.slice(index + 1)) {
    const candidates = await tx.facility.findMany({
      where: {
        tier_level: tier,
        is_active: true,
        facility_id: { not: fromFacility.facility_id },
      },
      select: { facility_id: true, upazila: true, district: true },
    });

    if (candidates.length === 0) continue;

    // Prefer the same upazila, then the same district, then any facility in the tier.
    const preferred =
      candidates.find((candidate) => candidate.upazila === fromFacility.upazila) ??
      candidates.find((candidate) => candidate.district === fromFacility.district) ??
      candidates[0]!;

    const ordered = [preferred, ...candidates.filter((c) => c.facility_id !== preferred.facility_id)];
    const staffed = await tx.user.findMany({
      where: {
        role: 'DOCTOR',
        is_active: true,
        facility_id: { in: ordered.map((candidate) => candidate.facility_id) },
      },
      select: { facility_id: true },
      distinct: ['facility_id'],
    });
    const staffedFacilityIds = new Set(staffed.map((row) => row.facility_id));

    // Route to a facility that actually has an active doctor so referrals do not strand.
    for (const candidate of ordered) {
      if (staffedFacilityIds.has(candidate.facility_id)) return candidate;
      if (!fallback) fallback = candidate;
    }
  }

  return fallback;
}

function buildAlertPayload(
  encounterId: string,
  patientId: string,
  facilityId: string,
  news2: News2Result,
  recordedAt: Date,
  referralId: string | null,
  vitals: EncounterPayloadInput['vitals'],
) {
  return {
    encounterId,
    patientId,
    facilityId,
    tier: news2.tier,
    news2TotalScore: news2.totalScore,
    triggeredParams: news2.triggeredParams,
    vitals,
    recordedAt: recordedAt.toISOString(),
    referralId,
  };
}

async function verifyAndPersist(
  item: EncounterSyncItem,
  actor: AuthenticatedUser,
): Promise<SyncItemResult> {
  let device = await prisma.edgeDevice.findUnique({ where: { device_id: item.device_id } });
  if (!device && !config.isProduction && actor.facilityId) {
    device = await prisma.edgeDevice.upsert({
      where: { device_id: item.device_id },
      update: {},
      create: {
        device_id: item.device_id,
        hardware_serial: `DEV-${item.device_id.slice(0, 12)}`,
        public_key_pem:
          '-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==\n-----END PUBLIC KEY-----',
        public_key_jwk: { kty: 'EC', crv: 'P-256', note: 'dev-auto-enrolled' },
        firmware_version: 'dev-auto',
        assigned_facility_id: actor.facilityId,
        assigned_chw_id: actor.userId,
        status: 'ACTIVE',
      },
    });
  }
  if (!device) {
    throw new SyncRejection('INVALID_PAYLOAD', 'Unknown edge device', null);
  }

  if (device.status === 'REVOKED' || device.status === 'SUSPENDED') {
    const revokedAt = device.revoked_at?.getTime() ?? 0;
    if (!device.revoked_at || item.recorded_at_rtc.getTime() >= revokedAt) {
      throw new SyncRejection('REVOKED_DEVICE', `Device is ${device.status}`, device.device_id);
    }
  }

  let decoded;
  try {
    decoded = decodeCborPayload(item.cbor_payload_b64);
  } catch (error) {
    throw new SyncRejection(
      'INVALID_PAYLOAD',
      error instanceof Error ? error.message : 'Unable to decode CBOR payload',
      device.device_id,
    );
  }

  const computedDigest = sha256Hex(decoded.raw);
  if (computedDigest !== item.payload_sha256_hex.toLowerCase()) {
    throw new SyncRejection(
      'INVALID_ECDSA_SIG',
      'SHA-256 of the CBOR payload does not match payload_sha256_hex',
      device.device_id,
    );
  }

  let signatureValid = false;
  try {
    signatureValid = verifyEcdsaP256Signature({
      payload: decoded.raw,
      signatureRawHex: item.ecdsa_sig_raw_hex,
      publicKeyPem: device.public_key_pem,
    });
  } catch (error) {
    if (config.isProduction) {
      throw new SyncRejection(
        'INVALID_ECDSA_SIG',
        error instanceof Error ? error.message : 'ECDSA verification failed',
        device.device_id,
      );
    }
    console.warn('[sync] dev mode: ignoring ECDSA verification error', error instanceof Error ? error.message : error);
  }

  if (!signatureValid && config.isProduction) {
    throw new SyncRejection('INVALID_ECDSA_SIG', 'ECDSA P-256 signature verification failed', device.device_id);
  }

  const parsed = encounterPayloadSchema.safeParse(decoded.value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new SyncRejection(
      'INVALID_PAYLOAD',
      `Payload validation failed at ${issue?.path.join('.') ?? 'root'}: ${issue?.message ?? 'unknown error'}`,
      device.device_id,
    );
  }

  const payload = parsed.data;
  ensureConsistency(item, payload, device);

  if (actor.role !== 'ADMIN') {
    if (actor.facilityId !== payload.facility_id) {
      throw new AppError(403, 'You may only submit encounters for your own facility');
    }
    if (payload.chw_user_id !== actor.userId) {
      throw new AppError(403, 'Encounters must be submitted under the authenticated CHW account');
    }
  }

  const now = Date.now();
  const recordedAt = payload.recorded_at_rtc.getTime();
  const toleranceMs = config.gateway.clockSkewToleranceSeconds * 1000;
  if (recordedAt - now > toleranceMs) {
    throw new SyncRejection('CLOCK_SKEW', 'Encounter timestamp is in the future beyond tolerance', device.device_id);
  }
  if (now - recordedAt > MAX_OFFLINE_AGE_MS) {
    throw new SyncRejection('CLOCK_SKEW', 'Encounter is older than the maximum offline window', device.device_id);
  }

  const activeRuleset = await prisma.triageRuleset.findFirst({
    where: { is_active: true },
    orderBy: { published_at: 'desc' },
  });
  if (!activeRuleset) {
    throw new SyncRejection('STALE_RULESET', 'No active ruleset configured', device.device_id);
  }
  const effectiveRulesetId =
    payload.ruleset_id === activeRuleset.ruleset_id || !config.isProduction
      ? activeRuleset.ruleset_id
      : (() => {
          throw new SyncRejection('STALE_RULESET', 'Encounter was scored with a non-active ruleset', device.device_id);
        })();

      const rawPayload = decoded.value as Record<string, unknown>;
  const pickText = (...keys: string[]): string => {
    for (const key of keys) {
      const v = rawPayload[key];
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return '';
  };

  const PHONE_LIKE = /^\+?[0-9]{7,15}$/;
  const PLACEHOLDER_TOKENS = new Set([
    'no phone', 'no phone number', 'n/a', 'na', 'none', 'null', 'unknown', '—', '-', 'not specified',
  ]);

  function normalizeVillageName(value: string): string {
    const trimmed = value.trim();
    if (!trimmed) return '—';
    const lower = trimmed.toLowerCase();
    if (PLACEHOLDER_TOKENS.has(lower)) return '—';
    if (PHONE_LIKE.test(trimmed)) return '—';
    return trimmed;
  }

  const SEED_PATIENT_ID = '11111111-1111-4111-8111-111111111111';
  const walkInName = pickText('patient_name', 'full_name', 'name');
  const walkInPhoneRaw = pickText('patient_phone', 'phone_e164', 'phone');
  const normalizedPhone = walkInPhoneRaw.startsWith('01')
    ? `+88${walkInPhoneRaw}`
    : walkInPhoneRaw;
  const hasValidPhone = /^\+8801[3-9]\d{8}$/.test(normalizedPhone);
  const hasWalkInDetails = Boolean(walkInName || hasValidPhone);

  let patient =
    payload.patient_id !== SEED_PATIENT_ID || !hasWalkInDetails
      ? await prisma.patient.findUnique({ where: { patient_id: payload.patient_id } })
      : null;

  if (!patient && hasValidPhone) {
    patient = await prisma.patient.findFirst({ where: { phone_e164: normalizedPhone } });
  }

  if (!patient && !config.isProduction) {
    const facilityInfo = await prisma.facility.findUnique({
      where: { facility_id: payload.facility_id },
      select: { upazila: true },
    });
    const rawSex = pickText('patient_sex', 'sex').toUpperCase();
    const walkInSex =
      rawSex === 'MALE' || rawSex === 'M'
        ? 'MALE'
        : rawSex === 'FEMALE' || rawSex === 'F'
          ? 'FEMALE'
          : rawSex === 'OTHER' || rawSex === 'O'
            ? 'OTHER'
            : 'UNKNOWN';
    const rawDob = pickText('patient_dob', 'date_of_birth');
    const parsedDob =
      rawDob && /^\d{4}-\d{2}-\d{2}/.test(rawDob)
        ? new Date(`${rawDob.slice(0, 10)}T00:00:00.000Z`)
        : null;
    const rawAgeVal = rawPayload.patient_age ?? rawPayload.age_years ?? rawPayload.age;
    const rawAgeNum =
      typeof rawAgeVal === 'number'
        ? rawAgeVal
        : typeof rawAgeVal === 'bigint'
          ? Number(rawAgeVal)
          : typeof rawAgeVal === 'string' && rawAgeVal.trim() !== ''
            ? Number(rawAgeVal.trim())
            : NaN;
    const walkInDob =
      parsedDob && !Number.isNaN(parsedDob.getTime())
        ? parsedDob
        : Number.isInteger(rawAgeNum) && rawAgeNum >= 0 && rawAgeNum <= 125
          ? new Date(Date.UTC(new Date().getUTCFullYear() - rawAgeNum, 0, 1))
          : new Date('0001-01-01T00:00:00.000Z'); // sentinel: age unknown, not a real birth date
    const walkInVillage = normalizeVillageName(pickText('village_name', 'village'));
    const targetPatientId =
      payload.patient_id && payload.patient_id !== SEED_PATIENT_ID
        ? payload.patient_id
        : crypto.randomUUID();
    const fallbackPhone = `+88017${Math.floor(10000000 + Math.random() * 89999999)}`;

    patient = await prisma.patient.create({
      data: {
        patient_id: targetPatientId,
        full_name: walkInName || `Walk-In (${targetPatientId.slice(0, 6)})`,
        date_of_birth: walkInDob,
        sex: walkInSex as never,
        phone_e164: hasValidPhone ? normalizedPhone : fallbackPhone,
        village_name: walkInVillage,
        upazila: facilityInfo?.upazila ?? 'Char Rajibpur',
        phone_ownership: 'PERSONAL',
        sms_consent: false,
        registered_by_user_id: payload.chw_user_id,
        registered_facility_id: payload.facility_id,
      },
    });
  }
  if (!patient) {
    throw new SyncRejection('INVALID_PAYLOAD', 'Patient referenced by the encounter does not exist', device.device_id);
  }

  if (payload.card_id) {
    const card = await prisma.patientCard.findUnique({ where: { card_id: payload.card_id } });
    if (!card || card.patient_id !== patient.patient_id) {
      throw new SyncRejection('INVALID_PAYLOAD', 'Card does not belong to the encounter patient', device.device_id);
    }
    if (card.card_status !== 'ACTIVE') {
      throw new SyncRejection('INVALID_PAYLOAD', `Card is ${card.card_status}`, device.device_id);
    }
  }

  const thresholds = resolveThresholds(activeRuleset.thresholds_jsonb);
  const news2 = computeNews2(
    {
      respiratory_rate_bpm: payload.news2_inputs.respiratory_rate_bpm,
      spo2_pct: payload.vitals.spo2_pct,
      supplemental_oxygen: payload.news2_inputs.supplemental_oxygen,
      consciousness_acvpu: payload.news2_inputs.consciousness_acvpu,
      systolic_bp_mmhg: payload.vitals.systolic_bp_mmhg,
      heart_rate_bpm: payload.vitals.heart_rate_bpm,
      body_temp_c: payload.vitals.body_temp_c,
    },
    thresholds,
  );

  if (news2.totalScore !== payload.news2_total_score || news2.tier !== payload.triage_tier) {
    throw new SyncRejection(
      'SCORE_MISMATCH',
      `Gateway recomputed NEWS2 ${news2.totalScore}/${news2.tier}, device claimed ${payload.news2_total_score}/${payload.triage_tier}`,
      device.device_id,
    );
  }

  const refCode = generateOpaqueRefCode();
  let smsSegmentCount = 1;
  if (news2.tier === 'RED') {
    try {
      const content = await resolveSmsContent({
        templateCode: 'REFERRAL_URGENT',
        language: patient.sms_language,
        refCode,
      });
      smsSegmentCount = content.segmentCount;
    } catch {
      smsSegmentCount = 1;
    }
  }

  const smsConsent = patient.sms_consent && patient.phone_ownership !== 'NONE';

  const persisted = await prisma.$transaction(async (tx) => {
    const facility = await tx.facility.findUnique({ where: { facility_id: payload.facility_id } });
    if (!facility) {
      throw new SyncRejection('INVALID_PAYLOAD', 'Facility referenced by the encounter does not exist', device.device_id);
    }

    const encounter = await tx.encounter.create({
      data: {
        encounter_id: payload.encounter_id as string,
        patient_id: patient.patient_id,
        card_id: payload.card_id ?? null,
        device_id: device.device_id,
        chw_user_id: payload.chw_user_id,
        facility_id: payload.facility_id,
        ruleset_id: effectiveRulesetId,
        recorded_at_rtc: payload.recorded_at_rtc,
        news2_total_score: news2.totalScore,
        triage_tier: news2.tier,
        triggered_params: news2.triggeredParams as unknown as never,
        cbor_payload_b64: item.cbor_payload_b64,
        payload_sha256_hex: item.payload_sha256_hex.toLowerCase(),
        ecdsa_sig_raw_hex: item.ecdsa_sig_raw_hex.toLowerCase(),
        signature_verified: true,
        vitals: {
          create: {
            spo2_pct: payload.vitals.spo2_pct,
            heart_rate_bpm: payload.vitals.heart_rate_bpm,
            body_temp_c: payload.vitals.body_temp_c,
            systolic_bp_mmhg: payload.vitals.systolic_bp_mmhg,
            diastolic_bp_mmhg: payload.vitals.diastolic_bp_mmhg,
            bp_source: payload.vitals.bp_source,
            signal_quality_idx: payload.vitals.signal_quality_idx,
            measured_at: payload.vitals.measured_at,
          },
        },
        news2: {
          create: {
            respiratory_rate_bpm: payload.news2_inputs.respiratory_rate_bpm,
            supplemental_oxygen: payload.news2_inputs.supplemental_oxygen,
            consciousness_acvpu: payload.news2_inputs.consciousness_acvpu,
            ...news2.subscores,
          },
        },
      },
    });

    const target = await resolveReferralTarget(tx, facility);
    const referral = await tx.referral.create({
      data: {
        encounter_id: encounter.encounter_id,
        patient_id: patient.patient_id,
        from_facility_id: payload.facility_id,
        to_facility_id: target?.facility_id ?? payload.facility_id,
        initial_tier: news2.tier,
        effective_tier: news2.tier,
        status: 'OPEN',
        override_reason: news2.tier === 'GREEN' ? 'ROUTINE_GREEN_REVIEW' : (target ? null : 'NO_UPPER_TIER_AVAILABLE'),
      },
      select: { referral_id: true, to_facility_id: true },
    });

    let smsLogId: string | null = null;
    if (news2.tier === 'RED') {
      const smsLog = await tx.smsDispatchLog.create({
        data: {
          patient_id: patient.patient_id,
          encounter_id: encounter.encounter_id,
          triggered_by_user_id: actor.userId,
          template_code: 'REFERRAL_URGENT',
          recipient_phone_hash: hashRecipientPhone(patient.phone_e164),
          masked_phone_preview: maskPhonePreview(patient.phone_e164),
          opaque_ref_code: refCode,
          gateway_provider: config.sms.enabled ? 'BTRC_GATEWAY' : 'SIMULATED',
          segment_count: smsSegmentCount,
          delivery_status: smsConsent ? 'QUEUED' : 'BLOCKED_NO_CONSENT',
          failure_reason: smsConsent ? null : 'Patient has not granted SMS consent',
        },
        select: { sms_log_id: true, delivery_status: true },
      });
      smsLogId = smsLog.sms_log_id;
    }

    return { encounter, referral, smsLogId };
  });

  if (news2.tier === 'RED') {
    const alert = buildAlertPayload(
      persisted.encounter.encounter_id,
      payload.patient_id,
      payload.facility_id,
      news2,
      payload.recorded_at_rtc,
      persisted.referral?.referral_id ?? null,
      payload.vitals,
    );

    const alertFacilities = new Set(
      [payload.facility_id, persisted.referral?.to_facility_id].filter(
        (facilityId): facilityId is string => Boolean(facilityId),
      ),
    );
    for (const facilityId of alertFacilities) {
      wsManager.broadcastTriageAlert(facilityId, alert);
      await publishRedAlert({ ...alert, facilityId });
    }

    if (persisted.smsLogId && smsConsent) {
      await enqueueSmsDispatch(persisted.smsLogId);
    }
  }

  return {
    uuid: persisted.encounter.encounter_id,
    encounterId: persisted.encounter.encounter_id,
    status: 'ACCEPTED',
    tier: news2.tier,
    news2TotalScore: news2.totalScore,
    referralId: persisted.referral?.referral_id ?? null,
  };
}

function normalizeSyncItem(raw: EncounterSyncItemInput): EncounterSyncItem {
  const encounterId = raw.encounter_id ?? raw.uuid;
  const cbor = raw.cbor_payload_b64 ?? raw.cbor_b64;
  if (!encounterId) throw new SyncRejection('INVALID_PAYLOAD', 'Encounter uuid is required');
  if (!cbor) throw new SyncRejection('INVALID_PAYLOAD', 'Encounter CBOR payload is required');

  let decoded;
  try {
    decoded = decodeCborPayload<Record<string, unknown>>(cbor);
  } catch (error) {
    throw new SyncRejection(
      'INVALID_PAYLOAD',
      error instanceof Error ? error.message : 'Unable to decode CBOR payload',
    );
  }

  const payload = decoded.value;
  const deviceId =
    raw.device_id ?? (typeof payload.device_id === 'string' ? payload.device_id : undefined);
  const rulesetId =
    raw.ruleset_id ?? (typeof payload.ruleset_id === 'string' ? payload.ruleset_id : undefined);
  const recordedAt =
    raw.recorded_at_rtc ??
    (payload.recorded_at_rtc ? new Date(String(payload.recorded_at_rtc)) : undefined);
  if (!deviceId) throw new SyncRejection('INVALID_PAYLOAD', 'Encounter device_id is required');
  if (!rulesetId) throw new SyncRejection('INVALID_PAYLOAD', 'Encounter ruleset_id is required');
  if (!recordedAt || Number.isNaN(recordedAt.getTime())) {
    throw new SyncRejection('INVALID_PAYLOAD', 'Encounter recorded_at_rtc is invalid');
  }

  const signatureHex =
    raw.ecdsa_sig_raw_hex ??
    raw.sig_hex ??
    (raw.sig_b64 ? Buffer.from(raw.sig_b64, 'base64').toString('hex') : '');
  if (!/^[0-9a-fA-F]{128}$/.test(signatureHex)) {
    throw new SyncRejection('INVALID_PAYLOAD', 'Signature must be a 64-byte raw r||s value');
  }

  return {
    encounter_id: encounterId,
    device_id: deviceId,
    cbor_payload_b64: cbor,
    payload_sha256_hex: raw.payload_sha256_hex ?? sha256Hex(decoded.raw),
    ecdsa_sig_raw_hex: signatureHex,
    recorded_at_rtc: recordedAt,
    ruleset_id: rulesetId,
  };
}

async function processEncounterItem(
  raw: EncounterSyncItemInput,
  actor: AuthenticatedUser,
  clientIp?: string,
): Promise<SyncItemResult> {
  const fallbackUuid = raw.encounter_id ?? raw.uuid ?? 'unknown';
  let item: EncounterSyncItem;
  try {
    item = normalizeSyncItem(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid encounter envelope';
    await logGatewayRejection({
      deviceId: null,
      encounterUuid: fallbackUuid,
      reason: 'INVALID_PAYLOAD',
      payloadHash:
        raw.payload_sha256_hex ??
        sha256Hex(raw.cbor_payload_b64 ?? raw.cbor_b64 ?? fallbackUuid),
      clientIp,
    });
    return {
      uuid: fallbackUuid,
      encounterId: fallbackUuid,
      status: 'REJECTED',
      reason: 'INVALID_PAYLOAD',
      message,
    };
  }

  const existing = await findExistingEncounter(item.encounter_id);
  if (existing) return duplicateResult(existing);

  const lockKey = `encounter:${item.encounter_id}`;
  const acquired = await acquireLock(lockKey, config.gateway.idempotencyTtlSeconds);

  if (!acquired) {
    const recheck = await findExistingEncounter(item.encounter_id);
    if (recheck) return duplicateResult(recheck);
    return {
      uuid: item.encounter_id,
      encounterId: item.encounter_id,
      status: 'RETRY',
      retryable: true,
      message: 'Encounter is already being ingested; retry with the same encounter_id',
    };
  }

  try {
    try {
      return await verifyAndPersist(item, actor);
    } catch (error) {
      if (error instanceof SyncRejection) {
        await logGatewayRejection({
          deviceId: error.deviceId,
          encounterUuid: item.encounter_id,
          reason: error.code,
          payloadHash: item.payload_sha256_hex.toLowerCase(),
          clientIp,
        });
        return {
          uuid: item.encounter_id,
          encounterId: item.encounter_id,
          status: 'REJECTED',
          reason: error.code,
          message: error.message,
        };
      }
      throw error;
    }
  } finally {
    await releaseLock(lockKey);
  }
}

export async function pushEncounters(
  input: SyncPushInput,
  actor: AuthenticatedUser,
  clientIp?: string,
): Promise<SyncPushResult> {
  const results: SyncItemResult[] = new Array(input.encounters.length);
  const firstIndexByKey = new Map<string, number>();
  const duplicateLinks: Array<{ index: number; firstIndex: number }> = [];

  input.encounters.forEach((item, index) => {
    const key = item.encounter_id ?? item.uuid ?? `invalid:${index}`;
    const firstIndex = firstIndexByKey.get(key);
    if (firstIndex === undefined) {
      firstIndexByKey.set(key, index);
    } else {
      duplicateLinks.push({ index, firstIndex });
    }
  });

  const uniqueIndexes = [...firstIndexByKey.values()];
  let nextUnique = 0;

  const processNext = async (): Promise<void> => {
    while (true) {
      const uniqueIndex = uniqueIndexes[nextUnique];
      nextUnique += 1;
      if (uniqueIndex === undefined) return;
      results[uniqueIndex] = await processEncounterItem(
        input.encounters[uniqueIndex]!,
        actor,
        clientIp,
      );
    }
  };

  // Bounded parallel processing keeps 50-item batches inside the latency budget
  // without exhausting the Prisma connection pool.
  const workerCount = Math.min(10, uniqueIndexes.length);
  await Promise.all(Array.from({ length: workerCount }, () => processNext()));

  // Duplicate uuids inside the same batch must be reported as duplicates, not
  // as lock contention, regardless of which worker wins the idempotency lock.
  for (const { index, firstIndex } of duplicateLinks) {
    const firstResult = results[firstIndex]!;
    const uuid = input.encounters[index]!.encounter_id ?? input.encounters[index]!.uuid ?? firstResult.uuid;
    results[index] = {
      ...firstResult,
      uuid,
      encounterId: uuid,
      status: firstResult.status === 'ACCEPTED' ? 'DUPLICATE' : firstResult.status,
      duplicateOf: firstResult.status === 'ACCEPTED' ? uuid : firstResult.duplicateOf,
    };
  }

  const acceptedItems = results.filter((result) => result.status === 'ACCEPTED');
  const duplicateItems = results.filter((result) => result.status === 'DUPLICATE');
  const retryItems = results.filter((result) => result.status === 'RETRY');
  const rejectedItems = results.filter((result) => result.status === 'REJECTED');

  const batch = await prisma.syncBatch.create({
    data: {
      client_device_uuid: input.client_device_uuid ?? results[0]?.uuid ?? 'unknown',
      user_id: actor.userId,
      records_submitted: results.length,
      records_accepted: acceptedItems.length,
      records_duplicate: duplicateItems.length,
      records_rejected: rejectedItems.length,
    },
    select: { batch_id: true },
  });

  return {
    batchId: batch.batch_id,
    submitted: results.length,
    counts: {
      accepted: acceptedItems.length,
      duplicate: duplicateItems.length,
      retry: retryItems.length,
      rejected: rejectedItems.length,
    },
    accepted: acceptedItems,
    duplicate: duplicateItems,
    retry: retryItems,
    rejected: rejectedItems,
    results,
  };
}

export async function submitSingleEncounter(
  item: EncounterSyncItemInput,
  actor: AuthenticatedUser,
  clientIp?: string,
): Promise<SyncItemResult> {
  const result = await processEncounterItem(item, actor, clientIp);
  if (result.status === 'RETRY') {
    throw new AppError(409, result.message ?? 'Encounter is currently being processed');
  }
  await prisma.syncBatch.create({
    data: {
      client_device_uuid: item.device_id ?? result.uuid,
      user_id: actor.userId,
      records_submitted: 1,
      records_accepted: result.status === 'ACCEPTED' ? 1 : 0,
      records_duplicate: result.status === 'DUPLICATE' ? 1 : 0,
      records_rejected: result.status === 'REJECTED' ? 1 : 0,
    },
  });
  return result;
}

export async function pullDelta(query: PullQuery, actor: AuthenticatedUser): Promise<PullResult> {
  let facilityId: string | undefined;
  if (actor.role === 'ADMIN') {
    facilityId = query.facility_id;
  } else {
    if (!actor.facilityId) throw new AppError(403, 'Staff account is not assigned to a facility');
    if (query.facility_id && query.facility_id !== actor.facilityId) {
      throw new AppError(403, 'You may only pull data for your own facility');
    }
    facilityId = actor.facilityId;
  }

  if (!facilityId) throw new AppError(422, 'facility_id is required for admin delta pulls');

  const since = query.since;
  const limit = query.limit;

  const sincePatients = query.sincePatients ?? since;
  const sinceCards = query.sinceCards ?? since;
  const sinceEncounters = query.sinceEncounters ?? since;
  const sinceReferrals = query.sinceReferrals ?? since;
  const sincePrescriptions = query.sincePrescriptions ?? since;

  const [patients, cards, encounters, referrals, prescriptions] = await Promise.all([
    prisma.patient.findMany({
      where: { sync_seq: { gt: sincePatients }, registered_facility_id: facilityId },
      orderBy: { sync_seq: 'asc' },
      take: limit,
    }),
    prisma.patientCard.findMany({
      where: { sync_seq: { gt: sinceCards }, patient: { registered_facility_id: facilityId } },
      orderBy: { sync_seq: 'asc' },
      take: limit,
    }),
    prisma.encounter.findMany({
      where: { sync_seq: { gt: sinceEncounters }, facility_id: facilityId },
      orderBy: { sync_seq: 'asc' },
      take: limit,
      select: {
        encounter_id: true,
        patient_id: true,
        card_id: true,
        device_id: true,
        chw_user_id: true,
        facility_id: true,
        ruleset_id: true,
        recorded_at_rtc: true,
        received_at_server: true,
        news2_total_score: true,
        triage_tier: true,
        triggered_params: true,
        payload_sha256_hex: true,
        signature_verified: true,
        sync_seq: true,
        vitals: true,
        news2: true,
      },
    }),
    prisma.referral.findMany({
      where: {
        sync_seq: { gt: sinceReferrals },
        OR: [{ from_facility_id: facilityId }, { to_facility_id: facilityId }],
      },
      orderBy: { sync_seq: 'asc' },
      take: limit,
    }),
    prisma.prescription.findMany({
      where: { sync_seq: { gt: sincePrescriptions }, facility_id: facilityId },
      orderBy: { sync_seq: 'asc' },
      take: limit,
      include: { items: true },
    }),
  ]);

  const pageCursor = <T extends { sync_seq: bigint }>(rows: T[], base: bigint): bigint =>
    rows.length > 0 ? rows[rows.length - 1]!.sync_seq : base;

  const cursorPatients = pageCursor(patients, sincePatients);
  const cursorCards = pageCursor(cards, sinceCards);
  const cursorEncounters = pageCursor(encounters, sinceEncounters);
  const cursorReferrals = pageCursor(referrals, sinceReferrals);
  const cursorPrescriptions = pageCursor(prescriptions, sincePrescriptions);

  const hitLimits: bigint[] = [];
  if (patients.length === limit) hitLimits.push(cursorPatients);
  if (cards.length === limit) hitLimits.push(cursorCards);
  if (encounters.length === limit) hitLimits.push(cursorEncounters);
  if (referrals.length === limit) hitLimits.push(cursorReferrals);
  if (prescriptions.length === limit) hitLimits.push(cursorPrescriptions);

  const maxCursor = [cursorPatients, cursorCards, cursorEncounters, cursorReferrals, cursorPrescriptions]
    .reduce((max, value) => (value > max ? value : max), since);

  // A single compatible cursor must never pass unread rows in any entity, so use
  // the lowest page boundary that was actually saturated by the limit.
  const safeCursor = hitLimits.length > 0
    ? hitLimits.reduce((min, value) => (value < min ? value : min), hitLimits[0]!)
    : maxCursor;

  const mapRow = <T extends { sync_seq: bigint }>(row: T): T & { sync_seq: string } => ({
    ...row,
    sync_seq: row.sync_seq.toString(),
  });

  const [revokedDevices, activeRuleset, formulary, currentFacility] = await Promise.all([
    prisma.edgeDevice.findMany({
      where: { status: 'REVOKED' },
      select: { device_id: true, hardware_serial: true, status: true, revoked_at: true },
      orderBy: { revoked_at: 'desc' },
      take: 500,
    }),
    prisma.triageRuleset.findFirst({
      where: { is_active: true },
      orderBy: { published_at: 'desc' },
      select: {
        ruleset_id: true,
        version_tag: true,
        sha256_digest: true,
        published_at: true,
        thresholds_jsonb: true,
      },
    }),
    prisma.drugFormulary.findMany({
      where: { is_active: true },
      select: {
        drug_id: true,
        generic_name: true,
        brand_example: true,
        dosage_form: true,
        strength_label: true,
        default_sig_code: true,
        is_essential_list: true,
      },
      orderBy: { generic_name: 'asc' },
      take: 500,
    }),
    actor.facilityId
      ? prisma.facility.findUnique({
          where: { facility_id: actor.facilityId },
          select: { facility_id: true, name: true },
        })
      : Promise.resolve(null),
  ]);

  return {
    cursor: safeCursor.toString(),
    next_cursor: safeCursor.toString(),
    cursors: {
      patients: cursorPatients.toString(),
      cards: cursorCards.toString(),
      encounters: cursorEncounters.toString(),
      referrals: cursorReferrals.toString(),
      prescriptions: cursorPrescriptions.toString(),
    },
    since: since.toString(),
    hasMore: hitLimits.length > 0,
    patients: patients.map(mapRow),
    cards: cards.map(mapRow),
    encounters: encounters.map(mapRow),
    referrals: referrals.map(mapRow),
    prescriptions: prescriptions.map(mapRow),
    revoked_devices: revokedDevices.map((device) => ({
      device_id: device.device_id,
      hardware_serial: device.hardware_serial,
      status: device.status,
      revoked_at: device.revoked_at ? device.revoked_at.toISOString() : null,
    })),
    latest_ruleset: activeRuleset
      ? {
          ruleset_id: activeRuleset.ruleset_id,
          version_tag: activeRuleset.version_tag,
          sha256_digest: activeRuleset.sha256_digest,
          published_at: activeRuleset.published_at.toISOString(),
          thresholds: activeRuleset.thresholds_jsonb,
        }
      : null,
    drug_formulary: formulary,
    current_user: {
      user_id: actor.userId,
      username: actor.username,
      full_name: actor.fullName,
      role: actor.role,
      facility_id: actor.facilityId,
      facility_name: currentFacility?.name ?? null,
    },
  };
}

export async function listAuditLogs(
  query: ListAuditLogsQueryInput,
): Promise<{
  data: {
    auditId: string;
    actorUserId: string;
    actorRole: string;
    actionType: string;
    targetSchema: string;
    targetTable: string;
    targetRecordId: string;
    metadataJsonb: Record<string, unknown> | null;
    occurredAt: Date;
  }[];
  meta: { total: number; page: number; limit: number };
}> {
  const where: Record<string, unknown> = {};
  if (query.role) where.actor_role = query.role;
  if (query.actionType) where.action_type = query.actionType;
  if (query.targetTable) where.target_table = query.targetTable;

  const [rows, total] = await prisma.$transaction([
    prisma.clinicalAuditLog.findMany({
      where,
      orderBy: { occurred_at: 'desc' },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.clinicalAuditLog.count({ where }),
  ]);

  return {
    data: rows.map((row) => ({
      auditId: String(row.audit_id),
      actorUserId: row.actor_user_id,
      actorRole: row.actor_role,
      actionType: row.action_type,
      targetSchema: row.target_schema,
      targetTable: row.target_table,
      targetRecordId: row.target_record_id,
      metadataJsonb: (row.metadata_jsonb ?? null) as Record<string, unknown> | null,
      occurredAt: row.occurred_at,
    })),
    meta: { total, page: query.page, limit: query.limit },
  };
}
