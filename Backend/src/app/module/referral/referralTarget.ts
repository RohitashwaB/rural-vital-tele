import type { Prisma } from '../../../generated/prisma/client';
import { AppError } from '../../utils/AppError';

export const FACILITY_LADDER = [
  'VILLAGE_CC',
  'UNION_SUBCENTRE',
  'UPAZILA_UHC',
  'DISTRICT_HOSPITAL',
] as const;

type ReferralTargetDb = Pick<Prisma.TransactionClient, 'facility' | 'user'>;

export interface FromFacilityRef {
  facility_id: string;
  tier_level: string;
  upazila: string;
  district: string;
}

/**
 * Resolves the receiving facility for a referral.
 * - If `requestedFacilityId` is supplied, validates it exists and is active.
 * - Otherwise walks upward along `FACILITY_LADDER`, preferring the same
 *   upazila -> same district -> first candidate, and prioritizes facilities
 *   that currently have at least one active DOCTOR so referrals do not strand.
 */
export async function resolveReferralTarget(
  db: ReferralTargetDb,
  fromFacility: FromFacilityRef,
  requestedFacilityId?: string,
): Promise<{ facility_id: string } | null> {
  if (requestedFacilityId) {
    const target = await db.facility.findUnique({
      where: { facility_id: requestedFacilityId },
      select: { facility_id: true, is_active: true },
    });
    if (!target || !target.is_active) {
      throw new AppError(404, 'Target facility not found');
    }
    return { facility_id: target.facility_id };
  }

  const index = FACILITY_LADDER.indexOf(
    fromFacility.tier_level as (typeof FACILITY_LADDER)[number],
  );

  let fallback: { facility_id: string } | null = null;

  for (const tier of FACILITY_LADDER.slice(index + 1)) {
    const candidates = await db.facility.findMany({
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

    const ordered = [
      preferred,
      ...candidates.filter((c) => c.facility_id !== preferred.facility_id),
    ];
    const staffed = await db.user.findMany({
      where: {
        role: 'DOCTOR',
        is_active: true,
        facility_id: { in: ordered.map((candidate) => candidate.facility_id) },
      },
      select: { facility_id: true },
      distinct: ['facility_id'],
    });
    const staffedFacilityIds = new Set(staffed.map((row) => row.facility_id));

    for (const candidate of ordered) {
      if (staffedFacilityIds.has(candidate.facility_id)) {
        return { facility_id: candidate.facility_id };
      }
      if (!fallback) fallback = { facility_id: candidate.facility_id };
    }
  }

  return fallback;
}
