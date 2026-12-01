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

export const verifyPayloadValidation = {
  body: z
    .object({
      device_id: z.string().uuid(),
      cbor_b64: z.string().min(4).max(2_000_000).optional(),
      cbor_payload_b64: z.string().min(4).max(2_000_000).optional(),
      sig_b64: z.string().min(8).max(512).optional(),
      sig_hex: z.string().min(16).max(256).optional(),
      ecdsa_sig_raw_hex: z.string().min(16).max(256).optional(),
      payload_sha256_hex: z.string().regex(/^[0-9a-fA-F]{64}$/).optional(),
    })
    .superRefine((value, ctx) => {
      if (!value.cbor_b64 && !value.cbor_payload_b64) {
        ctx.addIssue({ code: 'custom', path: ['cbor_b64'], message: 'cbor_b64 is required' });
      }
      if (!value.sig_b64 && !value.sig_hex && !value.ecdsa_sig_raw_hex) {
        ctx.addIssue({ code: 'custom', path: ['sig_b64'], message: 'sig_b64 is required' });
      }
    }),
};

export const listDevicesValidation = {
  query: z.object({
    status: z.enum(['ACTIVE', 'SUSPENDED', 'REVOKED']).optional(),
    facility_id: z.string().uuid().optional(),
  }),
};

