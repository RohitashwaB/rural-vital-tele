import { z } from 'zod';

const roleEnum = z.enum(['ADMIN', 'DOCTOR', 'CAREGIVER', 'PATIENT']);
const creatableRoleEnum = z.enum(['DOCTOR', 'CAREGIVER', 'PATIENT']);

const baseUserShape = {
  username: z
    .string()
    .trim()
    .min(3)
    .max(64)
    .regex(/^[A-Za-z0-9._-]+$/, 'username may only contain letters, digits, dot, underscore or dash'),
  email: z.string().trim().email().max(160).optional(),
  phone_e164: z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{7,14}$/, 'phone_e164 must be an E.164 number, e.g. +8801700000000'),
  password: z
    .string()
    .min(10, 'password must be at least 10 characters')
    .max(128)
    .regex(/[A-Za-z]/, 'password must contain a letter')
    .regex(/\d/, 'password must contain a digit'),
  role: creatableRoleEnum,
  facility_id: z.string().uuid().optional(),
  bmdc_reg_no: z.string().trim().min(4).max(64).optional(),
  full_name: z.string().trim().min(2).max(160),
  is_active: z.boolean().optional(),
};

export const createUserValidation = {
  body: z
    .object(baseUserShape)
    .superRefine((value, ctx) => {
      if (value.role === 'DOCTOR' && !value.bmdc_reg_no) {
        ctx.addIssue({
          code: 'custom',
          path: ['bmdc_reg_no'],
          message: 'bmdc_reg_no is required for DOCTOR accounts',
        });
      }
      if (value.role !== 'PATIENT' && !value.facility_id) {
        ctx.addIssue({
          code: 'custom',
          path: ['facility_id'],
          message: 'facility_id is required for staff accounts',
        });
      }
    }),
};

export const listUsersValidation = {
  query: z.object({
    role: roleEnum.optional(),
    facility_id: z.string().uuid().optional(),
    search: z.string().trim().min(1).max(120).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
};

export type ListUsersQueryInput = z.infer<typeof listUsersValidation.query>;

export type CreateUserBody = z.infer<typeof createUserValidation.body>;

export const toggleUserStatusValidation = {
  params: z.object({ id: z.string().uuid() }),
  body: z.object({ is_active: z.boolean() }),
};

export type ToggleUserStatusInput = z.infer<typeof toggleUserStatusValidation.body>;

export const updateUserValidation = {
  params: z.object({ id: z.string().uuid() }),
  body: z.object({
    facility_id: z.string().uuid(),
    transfer_devices: z.boolean().optional(),
  }),
};

export type UpdateUserInput = z.infer<typeof updateUserValidation.body>;