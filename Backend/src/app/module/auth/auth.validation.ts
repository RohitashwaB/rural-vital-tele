import { z } from 'zod';

export const loginValidation = {
  body: z.object({
    identifier: z
      .string()
      .trim()
      .min(3, 'identifier must be a username, email or E.164 phone number')
      .max(160),
    password: z.string().min(8, 'password must be at least 8 characters').max(200),
    device_fingerprint: z.string().trim().min(1).max(160).optional(),
  }),
};

export const refreshValidation = {
  body: z.object({
    refresh_token: z.string().min(20, 'refresh_token is required').max(512),
    device_fingerprint: z.string().trim().min(1).max(160).optional(),
  }),
};

export const logoutValidation = {
  body: z.object({
    refresh_token: z.string().min(20, 'refresh_token is required').max(512),
  }),
};

