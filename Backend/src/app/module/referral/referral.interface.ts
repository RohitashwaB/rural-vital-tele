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
  to_facility_id?: string;
  reason?: string;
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
    smsConsent: boolean;
    phoneOwnership: 'PERSONAL' | 'SHARED_HOUSEHOLD' | 'NONE';
    smsLanguage: 'BN' | 'EN';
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
  signatureVerified: boolean;
  deviceId: string;
  referredAt: Date;
  seenAt: Date | null;
  resolvedAt: Date | null;
  syncSeq: string;
  vitals: {
    spo2_pct: number;
    heart_rate_bpm: number;
    body_temp_c: number;
    systolic_bp_mmhg: number;
    diastolic_bp_mmhg: number;
    bp_source: string;
    signal_quality_idx: number;
    measured_at: Date;
    rr?: number | null;
    acvpu?: string | null;
    o2Therapy?: boolean | null;
  } | null;
}
