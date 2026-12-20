export interface CreatePatientInput {
  patient_id?: string;
  full_name: string;
  date_of_birth: Date;
  sex: 'MALE' | 'FEMALE' | 'OTHER' | 'UNKNOWN';
  blood_group?:
    | 'A_POS'
    | 'A_NEG'
    | 'B_POS'
    | 'B_NEG'
    | 'AB_POS'
    | 'AB_NEG'
    | 'O_POS'
    | 'O_NEG'
    | 'UNKNOWN';
  phone_e164: string;
  village_name: string;
  upazila: string;
  emergency_contact_phone?: string;
  nid_or_brn?: string;
  sms_consent?: boolean;
  phone_ownership?: 'PERSONAL' | 'SHARED_HOUSEHOLD' | 'NONE';
  sms_language?: 'BN' | 'EN';
  sms_pin?: string;
  registered_facility_id?: string;
  card?: {
    nfc_uid_hex: string;
    qr_serial_code: string;
  };
}

export interface SmsPrefsInput {
  sms_consent?: boolean;
  phone_ownership?: 'PERSONAL' | 'SHARED_HOUSEHOLD' | 'NONE';
  sms_language?: 'BN' | 'EN';
  sms_pin?: string | null;
  emergency_contact_phone?: string | null;
}

interface PatientCardView {
  cardId: string;
  nfcUidHex: string;
  qrSerialCode: string;
  cardStatus: 'ACTIVE' | 'LOST' | 'REVOKED' | 'REPLACED';
  issuedAt: Date;
  revokedAt: Date | null;
}

export interface PatientView {
  patientId: string;
  fullName: string;
  dateOfBirth: Date;
  sex: string;
  bloodGroup: string;
  phoneE164: string;
  villageName: string;
  upazila: string;
  emergencyContactPhone: string | null;
  smsConsent: boolean;
  phoneOwnership: string;
  smsLanguage: string;
  hasSmsPin: boolean;
  userId: string | null;
  registeredByUserId: string;
  registeredFacilityId: string;
  facilityName: string | null;
  cards: PatientCardView[];
  createdAt: Date;
  updatedAt: Date;
  syncSeq: string;
}

export interface PatientHistoryEncounter {
  encounterId: string;
  recordedAt: Date;
  news2TotalScore: number;
  triageTier: string;
  facilityId: string;
}

export interface ListPatientsQuery {
  cardUid?: string;
  phone?: string;
  search?: string;
  facility_id?: string;
  page: number;
  limit: number;
}

export interface UpdatePatientInput {
  full_name?: string;
  date_of_birth?: Date;
  sex?: 'MALE' | 'FEMALE' | 'OTHER' | 'UNKNOWN';
  blood_group?: 'A_POS' | 'A_NEG' | 'B_POS' | 'B_NEG' | 'AB_POS' | 'AB_NEG' | 'O_POS' | 'O_NEG' | 'UNKNOWN';
  phone_e164?: string;
  village_name?: string;
  upazila?: string;
  emergency_contact_phone?: string | null;
}
