export interface Diagnosis {
  id: string;
  icd10Code: string;
  name: string;
  nameBn: string;
  category: string;
}

export interface DrugFormulary {
  id: string;
  name: string;
  genericName: string;
  strength: string;
  form: 'TABLET' | 'CAPSULE' | 'SYRUP' | 'INJECTION' | 'DROPS' | 'CREAM' | 'INHALER' | 'OTHER';
  category: string;
  bnfCode: string;
  maxDailyDose?: string;
  contraindications?: string[];
}

export interface PrescriptionItem {
  drugId: string;
  drugName: string;
  genericName: string;
  strength: string;
  form: string;
  dosage: string;
  frequency: '1+0+1' | '1+1+1' | '0+0+1' | '1+0+0' | '0+1+0' | 'AS_DIRECTED';
  duration: number;
  durationUnit: 'DAYS' | 'WEEKS' | 'MONTHS';
  instructions?: string;
  instructionsBn?: string;
}

export interface Prescription {
  id: string;
  patientId: string;
  doctorId: string;
  facilityId: string;
  encounterId?: string;
  referralId?: string;
  diagnosisId: string;
  diagnosisName: string;
  items: PrescriptionItem[];
  status: 'DRAFT' | 'ISSUED' | 'DISPENSED' | 'CANCELLED';
  smsNotified: boolean;
  smsTemplateId?: string;
  createdAt: string;
  updatedAt: string;
  issuedAt?: string;
}

export interface DosageChip {
  label: string;
  value: PrescriptionItem['frequency'];
  description: string;
}