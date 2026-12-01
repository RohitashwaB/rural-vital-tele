export interface Vitals {
  spo2: number;
  hr: number;
  temp: number;
  bpSys: number;
  bpDia: number;
  rr: number;
  acvpu: 'A' | 'C' | 'V' | 'P' | 'U';
  o2Therapy: boolean;
}

export interface VitalsWithSQI extends Vitals {
  sqi: {
    spo2: number;
    hr: number;
    temp: number;
    bp: number;
    rr: number;
  };
}

export interface News2Inputs {
  spo2: number;
  hr: number;
  temp: number;
  bpSys: number;
  rr: number;
  acvpu: 'A' | 'C' | 'V' | 'P' | 'U';
  o2Therapy: boolean;
}

export interface News2Score {
  total: number;
  tier: 'RED' | 'YELLOW' | 'GREEN';
  breakdown: {
    spo2: number;
    hr: number;
    temp: number;
    bpSys: number;
    rr: number;
    acvpu: number;
    o2Therapy: number;
  };
  calculatedAt: string;
}

export interface Patient {
  id: string;
  uid: string;
  facilityId: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  gender: 'M' | 'F' | 'O';
  phone?: string;
  address?: string;
  emergencyContact?: string;
  smsConsent: boolean;
  preferredLanguage: 'EN' | 'BN';
  createdAt: string;
  updatedAt: string;
}

export interface Encounter {
  id: string;
  patientId: string;
  facilityId: string;
  doctorId: string;
  vitals: Vitals;
  news2Score: News2Score;
  chiefComplaint: string;
  notes?: string;
  startedAt: string;
  endedAt?: string;
  status: 'ACTIVE' | 'COMPLETED' | 'REFERRED';
}

export interface Referral {
  id: string;
  patientId: string;
  fromFacilityId: string;
  toFacilityId?: string;
  fromDoctorId: string;
  toDoctorId?: string;
  news2Score: News2Score;
  vitals: Vitals;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'COMPLETED' | 'OVERRIDDEN';
  priority: 'RED' | 'YELLOW' | 'GREEN';
  overrideReason?: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
}

export interface ReferralSummary {
  id: string;
  patientUid: string;
  patientName: string;
  fromFacility: string;
  toFacility?: string;
  news2Tier: 'RED' | 'YELLOW' | 'GREEN';
  news2Score: number;
  status: Referral['status'];
  createdAt: string;
  chiefComplaint: string;
}

export interface CBORPayload {
  patient_uid: string;
  vitals: Vitals;
  timestamp: number;
  kid: string;
  sig: Uint8Array;
}

export interface VerificationResult {
  valid: boolean;
  payload: CBORPayload | null;
  verifiedAt: number;
  keyId: string;
  error?: string;
}

export interface Device {
  id: string;
  kid: string;
  publicKey: JsonWebKey;
  facilityId: string;
  name: string;
  status: 'ACTIVE' | 'REVOKED' | 'PENDING';
  enrolledAt: string;
  revokedAt?: string;
  revokedReason?: string;
}

export interface Ruleset {
  id: string;
  version: number;
  thresholds: News2Thresholds;
  signedBy: string;
  signature: string;
  publishedAt: string;
  isActive: boolean;
}

export interface News2Thresholds {
  spo2: { red: number; yellow: [number, number]; green: number };
  hr: { red: [number, number]; yellow: [number, number][]; green: [number, number] };
  temp: { red: [number, number]; yellow: [number, number][]; green: [number, number] };
  bpSys: { red: [number, number]; yellow: [number, number][]; green: [number, number] };
  rr: { red: [number, number]; yellow: [number, number][]; green: [number, number] };
  acvpu: { red: string[]; yellow: string[]; green: string[] };
  o2Therapy: { red: boolean; yellow: boolean; green: boolean };
}

export interface WSAlertMessage {
  type: 'RED_ALERT' | 'YELLOW_ALERT' | 'GREEN_ALERT' | 'QUEUE_UPDATE' | 'SYNC_COMPLETE' | 'ERROR';
  referral?: ReferralSummary;
  queue?: ReferralSummary[];
  code?: string;
  message?: string;
}