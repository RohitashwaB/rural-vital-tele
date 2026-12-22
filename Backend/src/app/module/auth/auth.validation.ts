import { z } from 'zod';

export const loginValidation = {
  body: z
    .object({
      identifier: z
        .string()
        .trim()
        .min(3, 'identifier must be a username, email or E.164 phone number')
        .max(160)
        .optional(),
      username: z.string().trim().min(3).max(160).optional(),
      password: z.string().min(8, 'password must be at least 8 characters').max(200),
      device_fingerprint: z.string().trim().min(1).max(160).optional(),
    })
    .superRefine((value, ctx) => {
      if (!value.identifier && !value.username) {
        ctx.addIssue({
          code: 'custom',
          path: ['username'],
          message: 'username (or identifier) is required',
        });
      }
    }),
};

export const refreshValidation = {
  body: z.object({
    refresh_token: z.string().min(20, 'refresh_token is required').max(512).optional(),
    device_fingerprint: z.string().trim().min(1).max(160).optional(),
  }),
};

export const logoutValidation = {
  body: z.object({
    refresh_token: z.string().min(20, 'refresh_token is required').max(512).optional(),
  }),
};

