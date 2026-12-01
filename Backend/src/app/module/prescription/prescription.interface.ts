interface PrescriptionItemInput {
  drug_id: string;
  dosage_schedule?: string;
  duration_days: number;
  route?: string;
  meal_instruction?: string;
  quantity_dispensed?: number;
}

export interface CreatePrescriptionInput {
  encounter_id: string;
  diagnosis_id?: string;
  diagnosis?: {
    icd10_code: string;
    diagnosis_title: string;
    clinical_notes?: string;
    follow_up_date?: Date;
  };
  items: PrescriptionItemInput[];
  doctor_notes?: string;
  doctor_sig_hex?: string;
  valid_days?: number;
}

export interface FormularyView {
  drugId: string;
  genericName: string;
  brandExample: string | null;
  dosageForm: string;
  strengthLabel: string;
  defaultSigCode: string;
  isEssentialList: boolean;
}

export interface PrescriptionView {
  prescriptionId: string;
  prescriptionCode: string;
  encounterId: string;
  diagnosisId: string;
  patientId: string;
  doctorUserId: string;
  facilityId: string;
  doctorNotes: string | null;
  issuedAt: Date;
  validUntil: Date;
  diagnosis: {
    icd10Code: string;
    diagnosisTitle: string;
    clinicalNotes: string | null;
    followUpDate: Date | null;
  };
  items: Array<{
    itemId: string;
    drugId: string;
    genericName: string;
    strengthLabel: string;
    dosageSchedule: string;
    durationDays: number;
    route: string;
    mealInstruction: string;
    quantityDispensed: number;
  }>;
  syncSeq: string;
}
