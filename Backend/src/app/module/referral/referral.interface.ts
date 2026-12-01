export type ReferralStatusName =
  | 'OPEN'
  | 'IN_CONSULTATION'
  | 'COMPLETED'
  | 'REASSIGNED'
  | 'CANCELLED';

export interface CreateReferralInput {
  encounter_id: string;
  to_facility_id?: string;
  reason?: string;
}

export interface ReferralListQuery {
  status?: ReferralStatusName;
  tier?: 'GREEN' | 'YELLOW' | 'RED';
  facility_id?: string;
  facility?: string;
  assigned_doctor_id?: string;
  page: number;
  limit: number;
}

export interface ReferralUpdateInput {
  action: 'ASSIGN' | 'REASSIGN' | 'MARK_SEEN' | 'OVERRIDE_TIER' | 'COMPLETE' | 'CANCEL';
  assigned_doctor_id?: string;
  effective_tier?: 'GREEN' | 'YELLOW' | 'RED';
  override_reason?: string;
}

export interface ReferralView {
  referralId: string;
  encounterId: string;
  patientId: string;
  patient: {
    fullName: string;
    ageYears: number | null;
    sex: string;
    villageName: string;
    upazila: string;
    phoneE164: string;
  };
  fromFacility: { facilityId: string; name: string; tierLevel: string };
  toFacility: { facilityId: string; name: string; tierLevel: string };
  assignedDoctorId: string | null;
  assignedDoctorName: string | null;
  initialTier: string;
  effectiveTier: string;
  overrideReason: string | null;
  status: ReferralStatusName;
  news2TotalScore: number;
  referredAt: Date;
  seenAt: Date | null;
  resolvedAt: Date | null;
  syncSeq: string;
}
