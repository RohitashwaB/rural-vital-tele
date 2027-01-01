import { z } from 'zod';

export const medicineSchema = z.object({
  drugId: z.string().min(1, 'Select a medicine'),
  dosageSchedule: z.string().min(1),
  durationDays: z.number().min(1).max(365),
  mealInstruction: z.string().min(1),
  route: z.string().min(1),
});

export const prescriptionSchema = z.object({
  icd10Code: z
    .string()
    .trim()
    .min(1, 'ICD-10 code is required')
    .regex(/^[A-Za-z][0-9A-Za-z.]*$/, 'Invalid ICD-10 code format'),
  diagnosisTitle: z.string().trim().min(1, 'Diagnosis title is required'),
  followUpDate: z.string().optional(),
  doctorNotes: z.string().optional(),
  smsNotify: z.boolean().default(false),
  items: z.array(medicineSchema).min(1, 'Add at least one medicine').max(20),
});

export type RapidRxPayload = z.infer<typeof prescriptionSchema>;

export interface CreatePrescriptionInput {
  encounterId: string;
  diagnosis: {
    icd10Code: string;
    diagnosisTitle: string;
    clinicalNotes?: string;
    followUpDate?: string;
  };
  items: Array<{
    drugId: string;
    dosageSchedule: string;
    durationDays: number;
    route: string;
    mealInstruction: string;
  }>;
  doctorNotes?: string;
  validDays: number;
}

export function buildCreatePrescriptionInput(
  encounterId: string,
  data: RapidRxPayload,
): CreatePrescriptionInput {
  return {
    encounterId,
    diagnosis: {
      icd10Code: data.icd10Code,
      diagnosisTitle: data.diagnosisTitle,
      clinicalNotes: data.doctorNotes || undefined,
      followUpDate: data.followUpDate || undefined,
    },
    items: data.items.map((item) => ({
      drugId: item.drugId,
      dosageSchedule: item.dosageSchedule,
      durationDays: item.durationDays,
      route: item.route,
      mealInstruction: item.mealInstruction,
    })),
    doctorNotes: data.doctorNotes || undefined,
    validDays: 7,
  };
}

export type RapidRxSubmissionOutcome<TCreated extends { prescriptionId: string; prescriptionCode: string }> =
  | { status: 'skipped' }
  | { status: 'error'; error: string; fieldErrors: Record<string, string> }
  | { status: 'created'; created: TCreated; smsError: string | null };

export async function executeRapidRxSubmission<TCreated extends { prescriptionId: string; prescriptionCode: string }>(args: {
  encounterId: string;
  patientId: string;
  smsConsent: boolean;
  smsLanguage: 'BN' | 'EN';
  alreadyCreated: boolean;
  isPending: boolean;
  data: RapidRxPayload;
  createPrescription: (input: CreatePrescriptionInput) => Promise<TCreated>;
  dispatchSms: (input: {
    patientId: string;
    encounterId: string;
    prescriptionId: string;
    templateCode: 'RX_READY';
    language: 'BN' | 'EN';
  }) => Promise<unknown>;
}): Promise<RapidRxSubmissionOutcome<TCreated>> {
  if (args.alreadyCreated || args.isPending) {
    return { status: 'skipped' };
  }

  let created: TCreated;
  try {
    created = await args.createPrescription(
      buildCreatePrescriptionInput(args.encounterId, args.data),
    );
  } catch (e) {
    const fieldErrors: Record<string, string> = {};
    if (e && typeof e === 'object' && 'details' in e) {
      const details = (e as { details?: unknown }).details;
      if (details && typeof details === 'object' && !Array.isArray(details)) {
        for (const [key, value] of Object.entries(details)) {
          if (typeof value === 'string') fieldErrors[key] = value;
          else if (value && typeof value === 'object') fieldErrors[key] = String(value);
        }
      }
    }
    return {
      status: 'error',
      error: e instanceof Error ? e.message : 'Failed to issue prescription',
      fieldErrors,
    };
  }

  let smsError: string | null = null;
  if (args.data.smsNotify && args.smsConsent) {
    try {
      await args.dispatchSms({
        patientId: args.patientId,
        encounterId: args.encounterId,
        prescriptionId: created.prescriptionId,
        templateCode: 'RX_READY',
        language: args.smsLanguage,
      });
    } catch (e) {
      smsError = e instanceof Error ? e.message : 'Failed to send RX_READY SMS';
    }
  }

  return { status: 'created', created, smsError };
}
