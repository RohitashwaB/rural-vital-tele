import crypto from 'node:crypto';
import { Prisma } from '../../../generated/prisma/client';
import { prisma } from '../../lib/prisma';
import { config } from '../../config';
import { AppError } from '../../utils/AppError';
import { writeClinicalAudit } from '../../middleware/auditLogger';
import type { AuthenticatedUser } from '../../middleware/checkAuth';
import { findFacilityOrThrow, hashPassword } from '../user/user.service';
import type {
  CreatePatientInput,
  ListPatientsQuery,
  PatientHistoryEncounter,
  PatientView,
  SmsPrefsInput,
  UpdatePatientInput,
} from './patient.interface';

interface PatientRecord {
  patient_id: string;
  full_name: string;
  date_of_birth: Date;
  sex: string;
  blood_group: string;
  phone_e164: string;
  village_name: string;
  upazila: string;
  emergency_contact_phone: string | null;
  sms_consent: boolean;
  phone_ownership: string;
  sms_language: string;
  sms_pin_hash: string | null;
  user_id: string | null;
  registered_by_user_id: string;
  registered_facility_id: string;
  created_at: Date;
  updated_at: Date;
  sync_seq: bigint;
  cards: Array<{
    card_id: string;
    nfc_uid_hex: string;
    qr_serial_code: string;
    card_status: PatientView['cards'][number]['cardStatus'];
    issued_at: Date;
    revoked_at: Date | null;
  }>;
  facility?: { name: string } | null;
}

function toPatientView(patient: PatientRecord): PatientView {
  return {
    patientId: patient.patient_id,
    fullName: patient.full_name,
    dateOfBirth: patient.date_of_birth,
    sex: patient.sex,
    bloodGroup: patient.blood_group,
    phoneE164: patient.phone_e164,
    villageName: patient.village_name,
    upazila: patient.upazila,
    emergencyContactPhone: patient.emergency_contact_phone,
    smsConsent: patient.sms_consent,
    phoneOwnership: patient.phone_ownership,
    smsLanguage: patient.sms_language,
    hasSmsPin: Boolean(patient.sms_pin_hash),
    userId: patient.user_id,
    registeredByUserId: patient.registered_by_user_id,
    registeredFacilityId: patient.registered_facility_id,
    facilityName: patient.facility?.name ?? null,
    cards: patient.cards.map((card) => ({
      cardId: card.card_id,
      nfcUidHex: card.nfc_uid_hex,
      qrSerialCode: card.qr_serial_code,
      cardStatus: card.card_status,
      issuedAt: card.issued_at,
      revokedAt: card.revoked_at,
    })),
    createdAt: patient.created_at,
    updatedAt: patient.updated_at,
    syncSeq: patient.sync_seq.toString(),
  };
}

const PATIENT_INCLUDE = {
  cards: {
    orderBy: { issued_at: 'desc' as const },
    select: {
      card_id: true,
      nfc_uid_hex: true,
      qr_serial_code: true,
      card_status: true,
      issued_at: true,
      revoked_at: true,
    },
  },
  facility: { select: { name: true } },
};

function hashNationalId(nid: string): string {
  return crypto
    .createHmac('sha256', config.jwt.accessSecret)
    .update(nid.trim().toUpperCase())
    .digest('hex');
}

async function assertPatientAccess(
  patient: { patient_id: string; user_id: string | null; registered_facility_id: string },
  actor: AuthenticatedUser,
): Promise<void> {
  if (actor.role === 'ADMIN') return;

  if (actor.role === 'PATIENT') {
    if (patient.user_id !== actor.userId) {
      throw new AppError(403, 'Patients may only access their own record');
    }
    return;
  }

  if (!actor.facilityId) throw new AppError(403, 'Staff account is not assigned to a facility');
  if (patient.registered_facility_id === actor.facilityId) return;

  if (actor.role === 'DOCTOR') {
    const referral = await prisma.referral.findFirst({
      where: {
        patient_id: patient.patient_id,
        to_facility_id: actor.facilityId,
        status: { in: ['OPEN', 'IN_CONSULTATION', 'REASSIGNED'] },
      },
      select: { referral_id: true },
    });
    if (referral) return;
  }

  throw new AppError(403, 'Patient is outside your facility scope');
}

export async function createPatient(
  input: CreatePatientInput,
  actor: AuthenticatedUser,
): Promise<PatientView> {
  let facilityId = input.registered_facility_id ?? actor.facilityId;
  if (!facilityId) {
    throw new AppError(422, 'registered_facility_id is required for this account');
  }
  if (actor.role !== 'ADMIN' && actor.facilityId && facilityId !== actor.facilityId) {
    throw new AppError(403, 'You may only register patients at your own facility');
  }
  await findFacilityOrThrow(facilityId);

  const phoneOwnership = input.phone_ownership ?? 'PERSONAL';
  const smsConsent = input.sms_consent ?? false;

  if (smsConsent && phoneOwnership === 'NONE') {
    throw new AppError(422, 'SMS consent cannot be granted when phone ownership is NONE');
  }

  const patientId = input.patient_id ?? crypto.randomUUID();
  const nidHash = input.nid_or_brn ? hashNationalId(input.nid_or_brn) : null;
  const pinHash = input.sms_pin ? await hashPassword(input.sms_pin) : null;

  // Client-generated UUIDv4 upsert semantics: a retry/offline replay must not
  // fail or overwrite an existing clinical record.
  if (input.patient_id) {
    const existing = await prisma.patient.findUnique({
      where: { patient_id: input.patient_id },
      include: PATIENT_INCLUDE,
    });
    if (existing) {
      await assertPatientAccess(existing, actor);
      return toPatientView(existing);
    }
  }

  let created;
  try {
    created = await prisma.patient.create({
    data: {
      patient_id: patientId,
      nid_or_brn_hash: nidHash,
      full_name: input.full_name,
      date_of_birth: input.date_of_birth,
      sex: input.sex,
      blood_group: input.blood_group ?? 'UNKNOWN',
      phone_e164: input.phone_e164,
      village_name: input.village_name,
      upazila: input.upazila,
      emergency_contact_phone: input.emergency_contact_phone ?? null,
      sms_consent: smsConsent,
      phone_ownership: phoneOwnership,
      sms_language: input.sms_language ?? 'BN',
      sms_pin_hash: pinHash,
      registered_by_user_id: actor.userId,
      registered_facility_id: facilityId,
      ...(input.card
        ? {
            cards: {
              create: {
                nfc_uid_hex: input.card.nfc_uid_hex.toUpperCase(),
                qr_serial_code: input.card.qr_serial_code,
                issued_by_user_id: actor.userId,
              },
            },
          }
        : {}),
    },
      include: PATIENT_INCLUDE,
    });
  } catch (error) {
    if (
      input.patient_id &&
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      const raced = await prisma.patient.findUnique({
        where: { patient_id: input.patient_id },
        include: PATIENT_INCLUDE,
      });
      if (raced) {
        await assertPatientAccess(raced, actor);
        return toPatientView(raced);
      }
    }
    throw error;
  }

  await writeClinicalAudit({
    actorUserId: actor.userId,
    actorRole: actor.role,
    actionType: 'PATIENT_REGISTER',
    targetSchema: 'clinical_core',
    targetTable: 'patients',
    targetRecordId: patientId,
    metadata: { facilityId },
  });

  return toPatientView(created);
}

export async function getPatientById(
  patientId: string,
  actor: AuthenticatedUser,
): Promise<PatientView> {
  const patient = await prisma.patient.findUnique({
    where: { patient_id: patientId },
    include: PATIENT_INCLUDE,
  });

  if (!patient) throw new AppError(404, 'Patient not found');
  await assertPatientAccess(patient, actor);
  return toPatientView(patient);
}

async function lookupPatientByCard(
  cardUid: string,
  actor: AuthenticatedUser,
): Promise<PatientView & { matchedCardStatus: string; encounters: PatientHistoryEncounter[] }> {
  const normalized = cardUid.trim();

  const card = await prisma.patientCard.findFirst({
    where: {
      OR: [
        { nfc_uid_hex: normalized.toUpperCase() },
        { qr_serial_code: normalized },
        { qr_serial_code: normalized.toUpperCase() },
      ],
    },
    include: {
      patient: { include: PATIENT_INCLUDE },
    },
  });

  if (!card) throw new AppError(404, 'No patient is linked to this card');

  if (card.card_status !== 'ACTIVE' && actor.role !== 'ADMIN') {
    throw new AppError(410, `Card is ${card.card_status} and can no longer be used for lookup`);
  }

  await assertPatientAccess(card.patient, actor);

  const encounters = await prisma.encounter.findMany({
    where: { patient_id: card.patient_id },
    orderBy: { recorded_at_rtc: 'desc' },
    take: 20,
    select: {
      encounter_id: true,
      recorded_at_rtc: true,
      news2_total_score: true,
      triage_tier: true,
      facility_id: true,
    },
  });

  return {
    ...toPatientView(card.patient),
    matchedCardStatus: card.card_status,
    encounters: encounters.map((encounter) => ({
      encounterId: encounter.encounter_id,
      recordedAt: encounter.recorded_at_rtc,
      news2TotalScore: encounter.news2_total_score,
      triageTier: encounter.triage_tier,
      facilityId: encounter.facility_id,
    })),
  };
}

export async function listPatients(
  query: ListPatientsQuery,
  actor: AuthenticatedUser,
): Promise<{ patients: PatientView[]; total: number; page: number; limit: number }> {
  if (query.cardUid) {
    const patient = await lookupPatientByCard(query.cardUid, actor);
    return { patients: [patient], total: 1, page: 1, limit: 1 };
  }

  let facilityScope: string | undefined;
  if (actor.role === 'ADMIN' || actor.role === 'PATIENT') {
    facilityScope = actor.role === 'ADMIN' ? query.facility_id : undefined;
  } else {
    if (!actor.facilityId) throw new AppError(403, 'Staff account is not assigned to a facility');
    if (query.facility_id && query.facility_id !== actor.facilityId) {
      throw new AppError(403, 'You may only list patients from your own facility');
    }
    facilityScope = actor.facilityId;
  }

  const where = {
    ...(facilityScope ? { registered_facility_id: facilityScope } : {}),
    ...(query.phone ? { phone_e164: { contains: query.phone } } : {}),
    ...(query.search
      ? {
          OR: [
            { full_name: { contains: query.search, mode: 'insensitive' as const } },
            { village_name: { contains: query.search, mode: 'insensitive' as const } },
            { phone_e164: { contains: query.search } },
          ],
        }
      : {}),
    ...(actor.role === 'PATIENT' ? { user_id: actor.userId } : {}),
  };

  const [patients, total] = await prisma.$transaction([
    prisma.patient.findMany({
      where,
      include: PATIENT_INCLUDE,
      orderBy: { updated_at: 'desc' },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.patient.count({ where }),
  ]);

  return {
    patients: patients.map(toPatientView),
    total,
    page: query.page,
    limit: query.limit,
  };
}

export async function updateSmsPreferences(
  patientId: string,
  input: SmsPrefsInput,
  actor: AuthenticatedUser,
): Promise<PatientView> {
  const patient = await prisma.patient.findUnique({
    where: { patient_id: patientId },
    include: PATIENT_INCLUDE,
  });
  if (!patient) throw new AppError(404, 'Patient not found');
  await assertPatientAccess(patient, actor);

  const ownership = input.phone_ownership ?? patient.phone_ownership;
  let consent = input.sms_consent ?? patient.sms_consent;

  if (consent && ownership === 'NONE') {
    throw new AppError(422, 'SMS consent cannot be granted when phone ownership is NONE');
  }
  if (ownership === 'NONE') consent = false;

  let pinHash: string | null | undefined;
  if (input.sms_pin === null) pinHash = null;
  else if (typeof input.sms_pin === 'string') pinHash = await hashPassword(input.sms_pin);

  const updated = await prisma.patient.update({
    where: { patient_id: patientId },
    data: {
      ...(input.sms_consent !== undefined ? { sms_consent: consent } : { sms_consent: consent }),
      ...(input.phone_ownership ? { phone_ownership: ownership } : {}),
      ...(input.sms_language ? { sms_language: input.sms_language } : {}),
      ...(pinHash !== undefined ? { sms_pin_hash: pinHash } : {}),
      ...(input.emergency_contact_phone !== undefined
        ? { emergency_contact_phone: input.emergency_contact_phone }
        : {}),
    },
    include: PATIENT_INCLUDE,
  });

  await writeClinicalAudit({
    actorUserId: actor.userId,
    actorRole: actor.role,
    actionType: 'PATIENT_SMS_PREFS_UPDATE',
    targetSchema: 'clinical_core',
    targetTable: 'patients',
    targetRecordId: patientId,
    metadata: {
      smsConsent: updated.sms_consent,
      phoneOwnership: updated.phone_ownership,
      smsLanguage: updated.sms_language,
    },
  });

  return toPatientView(updated);
}

export async function updatePatient(
  patientId: string,
  input: UpdatePatientInput,
  actor: AuthenticatedUser,
): Promise<PatientView> {
  const patient = await prisma.patient.findUnique({
    where: { patient_id: patientId },
    include: PATIENT_INCLUDE,
  });
  if (!patient) throw new AppError(404, 'Patient not found');
  await assertPatientAccess(patient, actor);

  const data: Record<string, unknown> = {};
  if (input.full_name !== undefined) data.full_name = input.full_name.trim();
  if (input.date_of_birth !== undefined) data.date_of_birth = input.date_of_birth;
  if (input.sex !== undefined) data.sex = input.sex;
  if (input.blood_group !== undefined) data.blood_group = input.blood_group;
  if (input.phone_e164 !== undefined) data.phone_e164 = input.phone_e164;
  if (input.village_name !== undefined) data.village_name = input.village_name.trim();
  if (input.upazila !== undefined) data.upazila = input.upazila.trim();
  if (input.emergency_contact_phone !== undefined) data.emergency_contact_phone = input.emergency_contact_phone;

  if (Object.keys(data).length === 0) {
    throw new AppError(422, 'At least one patient field must be provided');
  }

  const updated = await prisma.patient.update({
    where: { patient_id: patientId },
    data,
    include: PATIENT_INCLUDE,
  });

  await writeClinicalAudit({
    actorUserId: actor.userId,
    actorRole: actor.role,
    actionType: 'PATIENT_DEMOGRAPHICS_UPDATE',
    targetSchema: 'clinical_core',
    targetTable: 'patients',
    targetRecordId: patientId,
    metadata: { updatedFields: Object.keys(data) },
  });

  return toPatientView(updated);
}
