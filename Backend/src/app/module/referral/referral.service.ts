import { prisma } from '../../lib/prisma';
import { AppError } from '../../utils/AppError';
import type { AuthenticatedUser } from '../../middleware/checkAuth';
import type {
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
  };
  patient: {
    patient_id: string;
    full_name: string;
    date_of_birth: Date;
    sex: string;
    phone_e164: string;
    village_name: string;
    upazila: string;
  };
  fromFacility: { facility_id: string; name: string; tier_level: string };
  toFacility: { facility_id: string; name: string; tier_level: string };
  doctor: { user_id: string; full_name: string } | null;
};

function calculateAge(dateOfBirth: Date): number | null {
  if (!(dateOfBirth instanceof Date) || Number.isNaN(dateOfBirth.getTime())) return null;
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
    referredAt: referral.referred_at,
    seenAt: referral.seen_at,
    resolvedAt: referral.resolved_at,
    syncSeq: referral.sync_seq.toString(),
  };
}

function scopeWhere(actor: AuthenticatedUser, query: ReferralListQuery) {
  const filters: Record<string, unknown> = {
    ...(query.status ? { status: query.status } : {}),
    ...(query.tier ? { effective_tier: query.tier } : {}),
    ...(query.assigned_doctor_id ? { assigned_doctor_id: query.assigned_doctor_id } : {}),
  };

  if (actor.role === 'ADMIN') {
    if (query.facility_id) {
      filters.OR = [
        { from_facility_id: query.facility_id },
        { to_facility_id: query.facility_id },
      ];
    }
    return filters;
  }

  if (actor.role === 'DOCTOR') {
    if (!actor.facilityId) return { ...filters, referral_id: { equals: 'none' } };
    filters.OR = [
      { to_facility_id: actor.facilityId },
      { assigned_doctor_id: actor.userId },
    ];
    if (query.facility_id && query.facility_id !== actor.facilityId) {
      throw new AppError(403, 'You may only list referrals for your own facility');
    }
    return filters;
  }

  // CAREGIVER
  if (!actor.facilityId) return { ...filters, referral_id: { equals: 'none' } };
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

export async function listReferrals(
  query: ReferralListQuery,
  actor: AuthenticatedUser,
): Promise<{ referrals: ReferralView[]; total: number; page: number; limit: number }> {
  const where = scopeWhere(actor, query);

  const [referrals, total] = await prisma.$transaction([
    prisma.referral.findMany({
      where,
      include: REFERRAL_INCLUDE,
      orderBy: [{ status: 'asc' }, { referred_at: 'desc' }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.referral.count({ where }),
  ]);

  return {
    referrals: referrals.map(toReferralView),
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
  return toReferralView(referral);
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
    case 'ASSIGN':
    case 'REASSIGN': {
      const doctorId = input.assigned_doctor_id!;
      await resolveDoctor(doctorId, referral.to_facility_id);
      data.assigned_doctor_id = doctorId;
      data.status = input.action === 'ASSIGN' ? 'IN_CONSULTATION' : 'REASSIGNED';
      data.seen_at = referral.seen_at ?? new Date();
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

  return toReferralView(updated);
}
