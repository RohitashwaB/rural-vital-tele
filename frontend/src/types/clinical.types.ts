export interface Vitals {
  spo2_pct: number;
  heart_rate_bpm: number;
  body_temp_c: number;
  systolic_bp_mmhg: number;
  diastolic_bp_mmhg: number;
  bp_source: 'BLE_GATT_0x1810' | 'MANUAL_CUFF_ENTRY';
  signal_quality_idx: number;
  measured_at: string;
  
  // CamelCase aliases for backward compatibility (optional - computed from snake_case)
  spo2?: number;
  hr?: number;
  temp?: number;
  bpSys?: number;
  bpDia?: number;
  bpSource?: 'BLE_GATT_0x1810' | 'MANUAL_CUFF_ENTRY';
  signalQualityIdx?: number;
  measuredAt?: string;
  
  // News2 calculation inputs (from News2Inputs)
  rr?: number;
  acvpu?: 'A' | 'C' | 'V' | 'P' | 'U';
  o2Therapy?: boolean;
}

export interface News2Inputs {
  respiratory_rate_bpm: number;
  supplemental_oxygen: boolean;
  consciousness_acvpu: 'ALERT' | 'CONFUSION' | 'VOICE' | 'PAIN' | 'UNRESPONSIVE';
  
  // CamelCase aliases for backward compatibility (optional - computed from snake_case)
  rr?: number;
  o2Therapy?: boolean;
  acvpu?: 'ALERT' | 'CONFUSION' | 'VOICE' | 'PAIN' | 'UNRESPONSIVE';
}

export interface News2Score {
  news2_total_score: number;
  triage_tier: 'RED' | 'YELLOW' | 'GREEN';
  resp_subscore: number;
  spo2_subscore: number;
  temp_subscore: number;
  bp_sys_subscore: number;
  hr_subscore: number;
  acvpu_subscore: number;
  o2_subscore: number;
}

export interface Patient {
  patientId: string;
  fullName: string;
  dateOfBirth: string;
  sex: 'MALE' | 'FEMALE' | 'OTHER' | 'UNKNOWN';
  bloodGroup: 'A_POS' | 'A_NEG' | 'B_POS' | 'B_NEG' | 'AB_POS' | 'AB_NEG' | 'O_POS' | 'O_NEG' | 'UNKNOWN';
  phoneE164: string;
  villageName: string;
  upazila: string;
  emergencyContactPhone: string | null;
  smsConsent: boolean;
  phoneOwnership: 'PERSONAL' | 'SHARED_HOUSEHOLD' | 'NONE';
  smsLanguage: 'BN' | 'EN';
  hasSmsPin: boolean;
  userId: string | null;
  registeredByUserId: string;
  registeredFacilityId: string;
  facilityName: string | null;
  cards: PatientCard[];
  createdAt: string;
  updatedAt: string;
  syncSeq: string;
}

export interface PatientCard {
  cardId: string;
  nfcUidHex: string;
  qrSerialCode: string;
  cardStatus: 'ACTIVE' | 'LOST' | 'REVOKED' | 'REPLACED';
  issuedAt: string;
  revokedAt: string | null;
}

export interface PatientSummary {
  patientId: string;
  fullName: string;
  dateOfBirth: string;
  sex: 'MALE' | 'FEMALE' | 'OTHER' | 'UNKNOWN';
  phoneE164: string;
  villageName: string;
  upazila: string;
  smsConsent: boolean;
  smsLanguage: 'BN' | 'EN';
  triageTier: 'RED' | 'YELLOW' | 'GREEN' | null;
  news2Score: number | null;
  lastEncounterAt: string | null;
}

export interface Encounter {
  encounter_id: string;
  patient_id: string;
  card_id: string | null;
  device_id: string;
  chw_user_id: string;
  facility_id: string;
  ruleset_id: string;
  recorded_at_rtc: string;
  received_at_server: string;
  news2_total_score: number;
  triage_tier: 'RED' | 'YELLOW' | 'GREEN';
  triggered_params: string[];
  cbor_payload_b64: string;
  payload_sha256_hex: string;
  ecdsa_sig_raw_hex: string;
  signature_verified: boolean;
  sync_seq: string;
  vitals?: Vitals;
  news2_inputs?: News2Inputs;
}

export interface Referral {
  referralId: string;
  encounterId: string;
  patientId: string;
  patient: {
    fullName: string;
    ageYears: number | null;
    sex: 'MALE' | 'FEMALE' | 'OTHER' | 'UNKNOWN';
    villageName: string;
    upazila: string;
    phoneE164: string;
    smsConsent?: boolean;
    phoneOwnership?: 'PERSONAL' | 'SHARED_HOUSEHOLD' | 'NONE';
    smsLanguage?: 'BN' | 'EN';
  };
  fromFacility: {
    facilityId: string;
    name: string;
    tierLevel: string;
  };
  toFacility: {
    facilityId: string;
    name: string;
    tierLevel: string;
  };
  assignedDoctorId: string | null;
  assignedDoctorName: string | null;
  initialTier: 'RED' | 'YELLOW' | 'GREEN';
  effectiveTier: 'RED' | 'YELLOW' | 'GREEN';
  overrideReason: string | null;
  status: 'OPEN' | 'IN_CONSULTATION' | 'COMPLETED' | 'REASSIGNED' | 'CANCELLED';
  news2TotalScore: number;
  signatureVerified?: boolean;
  deviceId?: string;
  referredAt: string;
  seenAt: string | null;
  resolvedAt: string | null;
  syncSeq: string;
  vitals?: Vitals;
}

export interface ReferralSummary {
  referralId: string;
  encounterId: string;
  patientId: string;
  patient: {
    fullName: string;
    ageYears: number | null;
    sex: 'MALE' | 'FEMALE' | 'OTHER' | 'UNKNOWN';
    villageName: string;
    upazila: string;
    phoneE164: string;
  };
  fromFacility: {
    facilityId: string;
    name: string;
    tierLevel: string;
  };
  toFacility: {
    facilityId: string;
    name: string;
    tierLevel: string;
  };
  assignedDoctorId: string | null;
  assignedDoctorName: string | null;
  initialTier: 'RED' | 'YELLOW' | 'GREEN';
  effectiveTier: 'RED' | 'YELLOW' | 'GREEN';
  overrideReason: string | null;
  status: 'OPEN' | 'IN_CONSULTATION' | 'COMPLETED' | 'REASSIGNED' | 'CANCELLED';
  news2TotalScore: number;
  referredAt: string;
  seenAt: string | null;
  resolvedAt: string | null;
  syncSeq: string;
}

export interface CBORPayload {
  encounter_id: string;
  patient_id: string;
  card_id: string | null;
  device_id: string;
  facility_id: string;
  chw_user_id: string;
  ruleset_id: string;
  recorded_at_rtc: string;
  vitals: Vitals;
  news2_inputs: News2Inputs;
  news2_total_score: number;
  triage_tier: 'RED' | 'YELLOW' | 'GREEN';
  notes: string | null;
}

export interface VerificationResult {
  valid: boolean;
  payload: CBORPayload | null;
  verifiedAt: number;
  keyId: string;
  error?: string;
}

export interface Device {
  deviceId: string;
  hardwareSerial: string;
  assignedFacilityId: string;
  assignedChwId: string | null;
  firmwareVersion: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
  enrolledAt: string;
  revokedAt: string | null;
  revocationReason: string | null;
  jwkThumbprint: string;
}

export interface Ruleset {
  rulesetId: string;
  versionTag: string;
  thresholds: News2Thresholds;
  sha256Digest: string;
  adminSignatureB64: string;
  signedByUserId: string;
  signedByName: string;
  isActive: boolean;
  publishedAt: string;
}

export interface News2Thresholds {
  redScoreThreshold: number;
  yellowScoreThreshold: number;
  singleParamRed: boolean;
  // Detailed per-parameter thresholds (used in ruleset editor)
  hr?: { red: [number, number]; yellow: [number, number][]; green: [number, number] };
  spo2?: { red: number; yellow: [number, number]; green: number };
  temp?: { red: [number, number]; yellow: [number, number][]; green: [number, number] };
  bpSys?: { red: [number, number]; yellow: [number, number][]; green: [number, number] };
  rr?: { red: [number, number]; yellow: [number, number][]; green: [number, number] };
  acvpu?: { red: string[]; yellow: string[]; green: string[] };
  o2Therapy?: { red: boolean; yellow: boolean; green: boolean };
}

export interface WSAlertMessage {
  type: 'CONNECTED' | 'TRIAGE_ALERT' | 'RED_ALERT' | 'YELLOW_ALERT' | 'GREEN_ALERT' | 'QUEUE_UPDATE' | 'SYNC_COMPLETE' | 'ERROR' | 'ping' | 'pong';
  facilityId?: string;
  role?: 'ADMIN' | 'DOCTOR' | 'CAREGIVER';
  serverTime?: string;
  event?: 'NEW_RED_REFERRAL';
  encounterId?: string;
  patientId?: string;
  tier?: 'RED' | 'YELLOW' | 'GREEN';
  news2TotalScore?: number;
  news2_score?: number;
  triggeredParams?: { param: string; label: string; value: number; subscore: number }[];
  vitals?: Vitals;
  recordedAt?: string;
  referralId?: string | null;
  referral_id?: string | null;
  patient_id?: string;
  emittedAt?: string;
  // Additional properties for different message types
  referral?: Referral;
  queue?: { tier: string; count: number }[];
  code?: string;
  message?: string;
}

export interface SmsTemplate {
  templateId: string;
  templateCode: string;
  language: 'BN' | 'EN';
  bodyTemplate: string;
  encodingType: 'UCS2_BN' | 'GSM7_EN';
  charCount: number;
  segmentCount: number;
  isActive: boolean;
}

export interface SmsLog {
  smsLogId: string;
  patientId: string;
  encounterId: string | null;
  prescriptionId: string | null;
  templateCode: string;
  maskedPhonePreview: string;
  opaqueRefCode: string;
  gatewayProvider: 'BTRC_GATEWAY' | 'SIMULATED';
  gatewayMessageId: string | null;
  segmentCount: number;
  deliveryStatus: 'QUEUED' | 'SENT_TO_GATEWAY' | 'DELIVERED' | 'FAILED' | 'BLOCKED_NO_CONSENT';
  failureReason: string | null;
  queuedAt: string;
  deliveredAt: string | null;
}

export interface AuditLog {
  auditId: string;
  actorUserId: string;
  actorRole: string;
  actionType: string;
  targetSchema: string;
  targetTable: string;
  targetRecordId: string;
  metadataJsonb: Record<string, unknown> | null;
  occurredAt: string;
}

export interface FormularyDrug {
  drugId: string;
  genericName: string;
  brandExample: string | null;
  dosageForm: string;
  strengthLabel: string;
  defaultSigCode: string;
  isEssentialList: boolean;
  category: string;
  bnfCode: string;
  strength: string;
  form: string;
  name: string;
}

export interface Diagnosis {
  diagnosisId: string;
  encounterId: string;
  referralId: string | null;
  patientId: string;
  doctorUserId: string;
  icd10Code: string;
  diagnosisTitle: string;
  clinicalNotes: string | null;
  followUpDate: string | null;
  diagnosedAt: string;
  syncSeq: string;
}

export interface PrescriptionItem {
  itemId: string;
  drugId: string;
  genericName: string;
  strengthLabel: string;
  dosageSchedule: string;
  durationDays: number;
  route: string;
  mealInstruction: string;
  quantityDispensed: number;
}

export interface Prescription {
  prescriptionId: string;
  prescriptionCode: string;
  encounterId: string;
  diagnosisId: string;
  patientId: string;
  doctorUserId: string;
  facilityId: string;
  doctorNotes: string | null;
  doctorSigHex: string | null;
  issuedAt: string;
  validUntil: string;
  diagnosis: Diagnosis;
  items: PrescriptionItem[];
  syncSeq: string;
}

export interface PaginatedResponse<T> {
  data: T[];
  meta: {
    total: number;
    page: number;
    limit: number;
  };
}