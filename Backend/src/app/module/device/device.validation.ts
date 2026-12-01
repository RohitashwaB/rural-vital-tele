import { z } from 'zod';

export const enrollDeviceValidation = {
  body: z.object({
    hardware_serial: z.string().trim().min(4).max(96),
    assigned_facility_id: z.string().uuid(),
    assigned_chw_id: z.string().uuid().optional(),
    public_key_pem: z
      .string()
      .trim()
      .min(50, 'public_key_pem must be a PEM-encoded public key')
      .max(4000),
    firmware_version: z.string().trim().min(1).max(48),
  }),
};

export const revokeDeviceValidation = {
  params: z.object({ id: z.string().uuid() }),
  body: z.object({
    reason: z.string().trim().min(3).max(500),
  }),
};

export const listDevicesValidation = {
  query: z.object({
    status: z.enum(['ACTIVE', 'SUSPENDED', 'REVOKED']).optional(),
    facility_id: z.string().uuid().optional(),
  }),
};

