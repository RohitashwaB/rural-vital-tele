import { z } from 'zod';

const thresholdsSchema = z
  .object({
    redScoreThreshold: z.coerce.number().int().min(1).max(20).default(7),
    yellowScoreThreshold: z.coerce.number().int().min(1).max(19).default(5),
    singleParamRed: z.boolean().default(true),
  })
  .passthrough()
  .superRefine((value, ctx) => {
    if (value.yellowScoreThreshold >= value.redScoreThreshold) {
      ctx.addIssue({
        code: 'custom',
        path: ['yellowScoreThreshold'],
        message: 'yellowScoreThreshold must be lower than redScoreThreshold',
      });
    }
  });

export const publishRulesetValidation = {
  body: z.object({
    version_tag: z
      .string()
      .trim()
      .min(3)
      .max(64)
      .regex(/^[A-Za-z0-9._-]+$/, 'version_tag may only contain letters, digits, dot, underscore or dash'),
    thresholds: thresholdsSchema,
    admin_signature_b64: z
      .string()
      .trim()
      .min(8, 'admin_signature_b64 must contain the administrator attestation')
      .max(4096),
    is_active: z.boolean().optional().default(true),
  }),
};

