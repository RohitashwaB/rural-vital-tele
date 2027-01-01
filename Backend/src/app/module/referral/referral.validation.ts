import { z } from 'zod';

const tierEnum = z.enum(['GREEN', 'YELLOW', 'RED']);
const statusEnum = z.enum(['OPEN', 'IN_CONSULTATION', 'COMPLETED', 'REASSIGNED', 'CANCELLED']);

export const listReferralsValidation = {
  query: z.object({
    status: statusEnum.optional(),
    tier: tierEnum.optional(),
    facility_id: z.string().uuid().optional(),
    facility: z.string().uuid().optional(),
    assigned_doctor_id: z.string().uuid().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
};

export const createReferralValidation = {
  body: z.object({
    encounter_id: z.string().uuid(),
    to_facility_id: z.string().uuid().optional(),
    reason: z.string().trim().min(3).max(500).optional(),
  }),
};

export const referralIdValidation = {
  params: z.object({ id: z.string().uuid() }),
};

export const updateReferralValidation = {
  params: z.object({ id: z.string().uuid() }),
  body: z
    .object({
      action: z.enum(['ASSIGN', 'REASSIGN', 'MARK_SEEN', 'OVERRIDE_TIER', 'COMPLETE', 'CANCEL']),
      assigned_doctor_id: z.string().uuid().optional(),
      to_facility_id: z.string().uuid().optional(),
      reason: z.string().trim().min(3).max(500).optional(),
      effective_tier: tierEnum.optional(),
      override_reason: z.string().trim().min(3).max(500).optional(),
    })
    .superRefine((value, ctx) => {
      if (value.action === 'ASSIGN' && !value.assigned_doctor_id) {
        ctx.addIssue({
          code: 'custom',
          path: ['assigned_doctor_id'],
          message: 'assigned_doctor_id is required for ASSIGN',
        });
      }
      if (value.action === 'REASSIGN' && !value.assigned_doctor_id && !value.to_facility_id) {
        ctx.addIssue({
          code: 'custom',
          path: ['assigned_doctor_id'],
          message: 'assigned_doctor_id or to_facility_id is required for REASSIGN',
        });
      }
      if (value.action === 'OVERRIDE_TIER') {
        if (!value.effective_tier) {
          ctx.addIssue({
            code: 'custom',
            path: ['effective_tier'],
            message: 'effective_tier is required for OVERRIDE_TIER',
          });
        }
        if (!value.override_reason) {
          ctx.addIssue({
            code: 'custom',
            path: ['override_reason'],
            message: 'override_reason is required for OVERRIDE_TIER',
          });
        }
      }
    }),
};


export type ReferralQueryInput = z.infer<typeof listReferralsValidation.query>;

export const referralCountValidation = {
  query: z.object({
    assigned_doctor_id: z.string().uuid().optional(),
  }),
};

export type ReferralCountQueryInput = z.infer<typeof referralCountValidation.query>;
