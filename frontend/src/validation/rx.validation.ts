import { z } from 'zod';

export const prescriptionItemSchema = z.object({
  drugId: z.string().min(1, 'Drug is required'),
  dosage: z.string().min(1, 'Dosage is required'),
  frequency: z.enum(['1+0+1', '1+1+1', '0+0+1', '1+0+0', '0+1+0', 'AS_DIRECTED']),
  duration: z.number().min(1).max(365),
  durationUnit: z.enum(['DAYS', 'WEEKS', 'MONTHS']),
  instructions: z.string().optional(),
  instructionsBn: z.string().optional(),
});

export const prescriptionSchema = z.object({
  patientId: z.string().min(1, 'Patient is required'),
  encounterId: z.string().optional(),
  referralId: z.string().optional(),
  diagnosisId: z.string().min(1, 'Diagnosis is required'),
  items: z.array(prescriptionItemSchema).min(1, 'At least one medication required'),
  smsNotify: z.boolean().default(false),
  smsTemplateId: z.string().optional(),
});

export type PrescriptionItemInput = z.infer<typeof prescriptionItemSchema>;
export type PrescriptionInput = z.infer<typeof prescriptionSchema>;