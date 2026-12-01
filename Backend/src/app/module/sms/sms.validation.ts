import { z } from 'zod';

export const dispatchSmsValidation = {
  body: z.object({
    patient_id: z.string().uuid(),
    encounter_id: z.string().uuid().optional(),
    prescription_id: z.string().uuid().optional(),
    template_code: z
      .string()
      .trim()
      .min(3)
      .max(48)
      .regex(/^[A-Z0-9_]+$/, 'template_code must be uppercase letters, digits or underscore'),
    language: z.enum(['BN', 'EN']).optional(),
  }),
};

export const listSmsLogsValidation = {
  query: z.object({
    patientId: z.string().uuid().optional(),
    status: z
      .enum(['QUEUED', 'SENT_TO_GATEWAY', 'DELIVERED', 'FAILED', 'BLOCKED_NO_CONSENT'])
      .optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
};

export const deliveryCallbackValidation = {
  body: z.object({
    gateway_message_id: z.string().trim().min(1).max(128),
    status: z.enum(['DELIVERED', 'FAILED']),
    failure_reason: z.string().trim().max(500).optional(),
    delivered_at: z.coerce.date().optional(),
  }),
};

export type ListSmsLogsQueryInput = z.infer<typeof listSmsLogsValidation.query>;
