import { Prisma } from '../../../generated/prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../utils/AppError';
import { resolveReferralTarget } from './referralTarget';
import type { AuthenticatedUser } from '../../middleware/checkAuth';
import type {
  CreateReferralInput,
  ReferralListQuery,
  ReferralStatusName,
  ReferralUpdateInput,
  ReferralView,
} from './referral.interface';

const REFERRAL_INCLUDE = {
  encounter: {
    select: {
      encounter_id: true,
      news2_total_score: true,
      triage_tier: true,
      recorded_at_rtc: true,
      signature_verified: true,
      device_id: true,
      vitals: {
        select: {
          spo2_pct: true,
          heart_rate_bpm: true,
          body_temp_c: true,
          systolic_bp_mmhg: true,
          diastolic_bp_mmhg: true,
          bp_source: true,
          signal_quality_idx: true,
          measured_at: true,
        },
      },
      news2: {
        select: {
          respiratory_rate_bpm: true,
          supplemental_oxygen: true,
          consciousness_acvpu: true,
        },
      },
    },
  },
  patient: {
    select: {
      patient_id: true,
      full_name: true,
      date_of_birth: true,
      sex: true,
      phone_e164: true,
      village_name: true,
      upazila: true,
      sms_consent: true,
      phone_ownership: true,
      sms_language: true,
    },
  },
  fromFacility: { select: { facility_id: true, name: true, tier_level: true } },
  toFacility: { select: { facility_id: true, name: true, tier_level: true } },
  doctor: { select: { user_id: true, full_name: true } },
};

type ReferralRecord = {
  referral_id: string;
  encounter_id: string;
  patient_id: string;
  initial_tier: string;
  effective_tier: string;
  override_reason: string | null;
  status: ReferralStatusName;
  referred_at: Date;
  seen_at: Date | null;
  resolved_at: Date | null;
  sync_seq: bigint;
  assigned_doctor_id: string | null;
  encounter: {
    encounter_id: string;
    news2_total_score: number;
    triage_tier: string;
    recorded_at_rtc: Date;
    signature_verified: boolean;
    device_id: string;
    vitals: {
      spo2_pct: number;
      heart_rate_bpm: number;
      body_temp_c: number;
      systolic_bp_mmhg: number;
      diastolic_bp_mmhg: number;
      bp_source: string;
      signal_quality_idx: number;
      measured_at: Date;
    } | null;
    news2: {
      respiratory_rate_bpm: number;
      supplemental_oxygen: boolean;
      consciousness_acvpu: string;
    } | null;
  };
  patient: {
    patient_id: string;
    full_name: string;
    date_of_birth: Date;
    sex: string;
    phone_e164: string;
    village_name: string;
    upazila: string;
    sms_consent: boolean;
    phone_ownership: 'PERSONAL' | 'SHARED_HOUSEHOLD' | 'NONE';
    sms_language: 'BN' | 'EN';
  };
  fromFacility: { facility_id: string; name: string; tier_level: string };
  toFacility: { facility_id: string; name: string; tier_level: string };
  doctor: { user_id: string; full_name: string } | null;
};

function calculateAge(dateOfBirth: Date): number | null {
  if (!(dateOfBirth instanceof Date) || Number.isNaN(dateOfBirth.getTime())) return null;
  // Sentinel DOB (year 0001) means age unknown — do not fabricate an age.
  if (dateOfBirth.getUTCFullYear() < 1900) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const monthDelta = now.getUTCMonth() - dateOfBirth.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && now.getUTCDate() < dateOfBirth.getUTCDate())) {
    age -= 1;
  }
  return age >= 0 ? age : null;
}

function toReferralView(referral: ReferralRecord): ReferralView {
  return {
    referralId: referral.referral_id,
    encounterId: referral.encounter_id,
    patientId: referral.patient_id,
    patient: {
      fullName: referral.patient.full_name,
      ageYears: calculateAge(referral.patient.date_of_birth),
      sex: referral.patient.sex,
      villageName: referral.patient.village_name,
      upazila: referral.patient.upazila,
      phoneE164: referral.patient.phone_e164,
      smsConsent: referral.patient.sms_consent,
      phoneOwnership: referral.patient.phone_ownership,
      smsLanguage: referral.patient.sms_language,
    },
    fromFacility: {
      facilityId: referral.fromFacility.facility_id,
      name: referral.fromFacility.name,
      tierLevel: referral.fromFacility.tier_level,
    },
    toFacility: {
      facilityId: referral.toFacility.facility_id,
      name: referral.toFacility.name,
      tierLevel: referral.toFacility.tier_level,
    },
    assignedDoctorId: referral.assigned_doctor_id,
    assignedDoctorName: referral.doctor?.full_name ?? null,
    initialTier: referral.initial_tier,
    effectiveTier: referral.effective_tier,
    overrideReason: referral.override_reason,
    status: referral.status,
    news2TotalScore: referral.encounter.news2_total_score,
    signatureVerified: referral.encounter.signature_verified,
    deviceId: referral.encounter.device_id,
    referredAt: referral.referred_at,
    seenAt: referral.seen_at,
    resolvedAt: referral.resolved_at,
    syncSeq: referral.sync_seq.toString(),
    vitals: referral.encounter.vitals
      ? {
          spo2_pct: Number(referral.encounter.vitals.spo2_pct),
          heart_rate_bpm: referral.encounter.vitals.heart_rate_bpm,
          body_temp_c: Number(referral.encounter.vitals.body_temp_c),
          systolic_bp_mmhg: referral.encounter.vitals.systolic_bp_mmhg,
          diastolic_bp_mmhg: referral.encounter.vitals.diastolic_bp_mmhg,
          bp_source: referral.encounter.vitals.bp_source,
          signal_quality_idx: referral.encounter.vitals.signal_quality_idx,
          measured_at: referral.encounter.vitals.measured_at,
          rr: referral.encounter.news2?.respiratory_rate_bpm ?? null,
          acvpu: referral.encounter.news2?.consciousness_acvpu ?? null,
          o2Therapy: referral.encounter.news2?.supplemental_oxygen ?? null,
        }
      : null,
  };
}

function scopeWhere(actor: AuthenticatedUser, query: ReferralListQuery): Prisma.ReferralWhereInput | null {
  const facilityFilter = query.facility_id ?? query.facility ?? undefined;
  const filters: Prisma.ReferralWhereInput = {
    ...(query.status ? { status: query.status } : {}),
    ...(query.tier ? { effective_tier: query.tier } : {}),
    ...(query.assigned_doctor_id ? { assigned_doctor_id: query.assigned_doctor_id } : {}),
  };

  if (actor.role === 'ADMIN') {
    if (facilityFilter) {
      filters.OR = [
        { from_facility_id: facilityFilter },
        { to_facility_id: facilityFilter },
      ];
    }
    return filters;
  }

  if (actor.role === 'DOCTOR') {
    if (!actor.facilityId) return null;
    filters.OR = [
      { to_facility_id: actor.facilityId },
      { assigned_doctor_id: actor.userId },
    ];
    if (facilityFilter && facilityFilter !== actor.facilityId) {
      throw new AppError(403, 'You may only list referrals for your own facility');
    }
    return filters;
  }

  // CAREGIVER
  if (!actor.facilityId) return null;
  filters.from_facility_id = actor.facilityId;
  return filters;
}

async function assertReferralAccess(
  referral: { assigned_doctor_id: string | null; to_facility_id: string; from_facility_id: string },
  actor: AuthenticatedUser,
): Promise<void> {
  if (actor.role === 'ADMIN') return;

  if (actor.role === 'DOCTOR') {
    if (!actor.facilityId) throw new AppError(403, 'Doctor is not assigned to a facility');
    if (referral.to_facility_id === actor.facilityId || referral.assigned_doctor_id === actor.userId) {
      return;
    }
    throw new AppError(403, 'Referral is outside your facility scope');
  }

  if (referral.from_facility_id !== actor.facilityId) {
    throw new AppError(403, 'Referral is outside your facility scope');
  }
}

export async function createReferral(
  input: CreateReferralInput,
  actor: AuthenticatedUser,
): Promise<ReferralView> {
  const encounter = await prisma.encounter.findUnique({
    where: { encounter_id: input.encounter_id },
    include: {
      facility: { select: { facility_id: true, tier_level: true, upazila: true, district: true } },
      referral: { select: { referral_id: true } },
    },
  });

  if (!encounter) throw new AppError(404, 'Encounter not found');
  if (encounter.referral) throw new AppError(409, 'Encounter already has a referral');

  if (actor.role !== 'ADMIN') {
    if (!actor.facilityId) throw new AppError(403, 'Staff account is not assigned to a facility');
    if (actor.facilityId !== encounter.facility_id) {
      throw new AppError(403, 'You may only refer encounters from your own facility');
    }
  }

  const target = await resolveReferralTarget(prisma, encounter.facility, input.to_facility_id);
  const toFacilityId = target?.facility_id ?? encounter.facility.facility_id;

  const created = await prisma.referral.create({
    data: {
      encounter_id: encounter.encounter_id,
      patient_id: encounter.patient_id,
      from_facility_id: encounter.facility_id,
      to_facility_id: toFacilityId,
      initial_tier: encounter.triage_tier,
      effective_tier: encounter.triage_tier,
      override_reason: input.reason ?? null,
      status: 'OPEN',
    },
    include: REFERRAL_INCLUDE,
  });

  return toReferralView(created as unknown as ReferralRecord);
}

export async function listReferrals(
  query: ReferralListQuery,
  actor: AuthenticatedUser,
): Promise<{ referrals: ReferralView[]; total: number; page: number; limit: number }> {
  const where = scopeWhere(actor, query);
  if (where === null) {
    return {
      referrals: [],
      total: 0,
      page: query.page,
      limit: query.limit,
    };
  }

  const [referrals, total] = await prisma.$transaction([
    prisma.referral.findMany({
      where,
      include: REFERRAL_INCLUDE,
      orderBy: [{ effective_tier: 'desc' }, { referred_at: 'asc' }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.referral.count({ where }),
  ]);

  return {
    referrals: referrals.map((r) => toReferralView(r as unknown as ReferralRecord)),
    total,
    page: query.page,
    limit: query.limit,
  };
}

export async function getReferralById(
  referralId: string,
  actor: AuthenticatedUser,
): Promise<ReferralView> {
  const referral = await prisma.referral.findUnique({
    where: { referral_id: referralId },
    include: REFERRAL_INCLUDE,
  });

  if (!referral) throw new AppError(404, 'Referral not found');
  await assertReferralAccess(referral, actor);
  return toReferralView(referral as unknown as ReferralRecord);
}

export async function countReferrals(
  doctorId: string,
  actor: AuthenticatedUser,
): Promise<number> {
  if (actor.role === 'DOCTOR' && doctorId !== actor.userId) {
    throw new AppError(403, 'You may only count your own referrals');
  }
  return prisma.referral.count({
    where: {
      assigned_doctor_id: doctorId,
      status: { in: ['OPEN', 'IN_CONSULTATION', 'REASSIGNED'] },
    },
  });
}

async function resolveDoctor(
  doctorId: string,
  receivingFacilityId: string,
): Promise<void> {
  const doctor = await prisma.user.findUnique({ where: { user_id: doctorId } });
  if (!doctor || !doctor.is_active) throw new AppError(404, 'Doctor not found');
  if (doctor.role !== 'DOCTOR') throw new AppError(422, 'assigned_doctor_id must be a DOCTOR');
  if (doctor.facility_id !== receivingFacilityId) {
    throw new AppError(422, 'Doctor must belong to the receiving facility');
  }
}

export async function updateReferral(
  referralId: string,
  input: ReferralUpdateInput,
  actor: AuthenticatedUser,
): Promise<ReferralView> {
  const referral = await prisma.referral.findUnique({
    where: { referral_id: referralId },
    include: REFERRAL_INCLUDE,
  });

  if (!referral) throw new AppError(404, 'Referral not found');
  await assertReferralAccess(referral, actor);

  if (referral.status === 'COMPLETED' || referral.status === 'CANCELLED') {
    throw new AppError(409, `Referral is already ${referral.status}`);
  }

  if ((input.action === 'ASSIGN' || input.action === 'REASSIGN') && actor.role === 'CAREGIVER') {
    throw new AppError(403, 'Only doctors or administrators may assign referrals');
  }

  const data: Record<string, unknown> = {};

  switch (input.action) {
    case 'ASSIGN': {
      const doctorId = input.assigned_doctor_id!;
      const targetFacilityId = input.to_facility_id ?? referral.to_facility_id;
      await resolveDoctor(doctorId, targetFacilityId);
      data.assigned_doctor_id = doctorId;
      if (input.to_facility_id && input.to_facility_id !== referral.to_facility_id) {
        data.to_facility_id = input.to_facility_id;
      }
      data.status = 'IN_CONSULTATION';
      data.seen_at = referral.seen_at ?? new Date();
      if (input.reason) {
        data.override_reason = input.reason;
      }

      const claimed = await prisma.referral.updateMany({
        where: {
          referral_id: referralId,
          assigned_doctor_id: null,
          status: { notIn: ['COMPLETED', 'CANCELLED'] },
        },
        data,
      });
      if (claimed.count === 0) {
        throw new AppError(409, 'Referral is already assigned or closed');
      }
      const updated = await prisma.referral.findUniqueOrThrow({
        where: { referral_id: referralId },
        include: REFERRAL_INCLUDE,
      });
      return toReferralView(updated as unknown as ReferralRecord);
    }
    case 'REASSIGN': {
      const targetFacilityId = input.to_facility_id ?? referral.to_facility_id;
      const isFacilityTransfer = Boolean(
        input.to_facility_id && input.to_facility_id !== referral.to_facility_id,
      );
      if (input.assigned_doctor_id) {
        await resolveDoctor(input.assigned_doctor_id, targetFacilityId);
        data.assigned_doctor_id = input.assigned_doctor_id;
        data.status = 'REASSIGNED';
        data.seen_at = referral.seen_at ?? new Date();
      } else {
        if (!isFacilityTransfer) {
          throw new AppError(422, 'Select a doctor or a different facility to reassign');
        }
        const facility = await prisma.facility.findUnique({
          where: { facility_id: targetFacilityId },
          select: { facility_id: true },
        });
        if (!facility) throw new AppError(404, 'Target facility not found');
        // Facility-only transfers land unassigned in the receiving facility's OPEN queue.
        data.assigned_doctor_id = null;
        data.status = 'OPEN';
      }
      if (isFacilityTransfer) {
        data.to_facility_id = input.to_facility_id;
      }
      if (input.reason) {
        data.override_reason = input.reason;
      }
      break;
    }
    case 'MARK_SEEN': {
      if (actor.role === 'CAREGIVER') {
        throw new AppError(403, 'Only clinicians may mark referrals as seen');
      }
      data.status = 'IN_CONSULTATION';
      data.seen_at = referral.seen_at ?? new Date();
      break;
    }
    case 'OVERRIDE_TIER': {
      if (actor.role !== 'DOCTOR' && actor.role !== 'ADMIN') {
        throw new AppError(403, 'Only clinicians may override the triage tier');
      }
      data.effective_tier = input.effective_tier;
      data.override_reason = input.override_reason;
      break;
    }
    case 'COMPLETE': {
      if (actor.role === 'CAREGIVER') {
        throw new AppError(403, 'Only clinicians may complete referrals');
      }
      data.status = 'COMPLETED';
      data.resolved_at = new Date();
      break;
    }
    case 'CANCEL': {
      if (actor.role !== 'ADMIN' && actor.role !== 'DOCTOR') {
        throw new AppError(403, 'Only doctors or administrators may cancel referrals');
      }
      data.status = 'CANCELLED';
      data.resolved_at = new Date();
      break;
    }
    default:
      throw new AppError(422, 'Unsupported referral action');
  }

  const updated = await prisma.referral.update({
    where: { referral_id: referralId },
    data,
    include: REFERRAL_INCLUDE,
  });

  return toReferralView(updated as unknown as ReferralRecord);
}
