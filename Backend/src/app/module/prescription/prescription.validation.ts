import { z } from 'zod';

const prescriptionItemSchema = z.object({
  drug_id: z.string().uuid(),
  dosage_schedule: z.string().trim().min(1).max(64).optional(),
  duration_days: z.coerce.number().int().min(1).max(365),
  route: z.string().trim().min(1).max(32).optional(),
  meal_instruction: z.string().trim().min(1).max(64).optional(),
  quantity_dispensed: z.coerce.number().int().min(1).max(1000).optional(),
});

export const createPrescriptionValidation = {
  body: z
    .object({
      encounter_id: z.string().uuid(),
      diagnosis_id: z.string().uuid().optional(),
      diagnosis: z
        .object({
          icd10_code: z
            .string()
            .trim()
            .min(2)
            .max(16)
            .regex(/^[A-Za-z][0-9A-Za-z.]*$/, 'icd10_code must look like "A09" or "I10.9"'),
          diagnosis_title: z.string().trim().min(2).max(200),
          clinical_notes: z.string().trim().max(4000).optional(),
          follow_up_date: z.coerce.date().optional(),
        })
        .optional(),
      items: z.array(prescriptionItemSchema).min(1).max(20),
      doctor_notes: z.string().trim().max(4000).optional(),
      doctor_sig_hex: z.string().trim().min(8).max(256).optional(),
      valid_days: z.coerce.number().int().min(1).max(90).default(7),
    })
    .superRefine((value, ctx) => {
      if (!value.diagnosis_id && !value.diagnosis) {
        ctx.addIssue({
          code: 'custom',
          path: ['diagnosis'],
          message: 'Provide diagnosis_id or a new diagnosis object',
        });
      }
    }),
};

export const listPrescriptionsValidation = {
  query: z.object({
    patientId: z.string().uuid().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
};

export const prescriptionIdValidation = {
  params: z.object({ id: z.string().uuid() }),
};

export const formularyValidation = {
  query: z.object({
    search: z.string().trim().min(1).max(120).optional(),
    essentialOnly: z
      .union([z.boolean(), z.enum(['true', 'false'])])
      .transform((value) => value === true || value === 'true')
      .optional(),
  }),
};

export type ListPrescriptionsQueryInput = z.infer<typeof listPrescriptionsValidation.query>;
