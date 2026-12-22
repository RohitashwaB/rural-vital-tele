import { z } from 'zod';
import { config } from '../../config';

const MAX_CBOR_CHARS = config.gateway.maxPayloadBytes;

const hex64 = z.string().regex(/^[0-9a-fA-F]{64}$/, 'must be a 64-character SHA-256 hex digest');
const hex128 = z
  .string()
  .regex(/^[0-9a-fA-F]{128}$/, 'must be a 128-character (64-byte) raw ECDSA r||s signature');

const encounterSyncItemSchema = z
  .object({
    encounter_id: z.string().uuid().nullish(),
    uuid: z.string().uuid().nullish(),
    device_id: z.string().uuid().nullish(),
    cbor_payload_b64: z
      .string()
      .min(4)
      .max(MAX_CBOR_CHARS, `cbor_payload_b64 exceeds the ${MAX_CBOR_CHARS} character payload budget`)
      .nullish(),
    cbor_b64: z
      .string()
      .min(4)
      .max(MAX_CBOR_CHARS, `cbor_b64 exceeds the ${MAX_CBOR_CHARS} character payload budget`)
      .nullish(),
    payload_sha256_hex: hex64.nullish(),
    ecdsa_sig_raw_hex: hex128.nullish(),
    sig_b64: z.string().min(8).max(512).nullish(),
    sig_hex: z.string().min(16).max(256).nullish(),
    recorded_at_rtc: z.coerce.date().nullish(),
    ruleset_id: z.string().uuid().nullish(),
  })
  .superRefine((value, ctx) => {
    if (!value.encounter_id && !value.uuid) {
      ctx.addIssue({ code: 'custom', path: ['uuid'], message: 'uuid (or encounter_id) is required' });
    }
    if (!value.cbor_payload_b64 && !value.cbor_b64) {
      ctx.addIssue({ code: 'custom', path: ['cbor_b64'], message: 'cbor_b64 (or cbor_payload_b64) is required' });
    }
    if (!value.ecdsa_sig_raw_hex && !value.sig_hex && !value.sig_b64) {
      ctx.addIssue({ code: 'custom', path: ['sig_b64'], message: 'sig_b64 (or sig_hex/ecdsa_sig_raw_hex) is required' });
    }
  });

const syncPushBaseSchema = z.object({
  client_device_uuid: z.string().trim().min(4).max(96).nullish(),
  encounters: z.array(encounterSyncItemSchema).min(1).max(50),
});

export const syncPushValidation = {
  body: syncPushBaseSchema.superRefine((value, ctx) => {
    const totalPayloadChars = value.encounters.reduce(
      (sum, encounter) => sum + (encounter.cbor_payload_b64 ?? encounter.cbor_b64 ?? '').length,
      0,
    );

    if (totalPayloadChars > MAX_CBOR_CHARS) {
      ctx.addIssue({
        code: 'custom',
        path: ['encounters'],
        message: `Total CBOR payload exceeds the ${MAX_CBOR_CHARS} character batch budget`,
      });
    }
  }),
};

export const createEncounterValidation = {
  body: encounterSyncItemSchema,
};

const sinceParam = z
  .string()
  .regex(/^\d+$/, 'since cursors must be non-negative integers')
  .optional();

export const pullValidation = {
  query: z.object({
    since: sinceParam.default('0'),
    since_patients: sinceParam,
    since_cards: sinceParam,
    since_encounters: sinceParam,
    since_referrals: sinceParam,
    since_prescriptions: sinceParam,
    limit: z.coerce.number().int().min(1).max(200).default(100),
    facility_id: z.string().uuid().optional(),
  }),
};

export const encounterPayloadSchema = z
    .object({
    patient_id: z.string().uuid(),
    card_id: z.string().uuid().nullish(),
    device_id: z.string().uuid(),
    facility_id: z.string().uuid(),
    chw_user_id: z.string().uuid(),
    ruleset_id: z.string().uuid(),
    recorded_at_rtc: z.coerce.date(),
    vitals: z.object({
      spo2_pct: z.number().min(0).max(100),
      heart_rate_bpm: z.number().int().min(10).max(300),
      body_temp_c: z.number().min(25).max(45),
      systolic_bp_mmhg: z.number().int().min(40).max(300),
      diastolic_bp_mmhg: z.number().int().min(20).max(200),
      bp_source: z.enum(['BLE_GATT_0x1810', 'MANUAL_CUFF_ENTRY']),
      signal_quality_idx: z.number().int().min(0).max(100),
      measured_at: z.coerce.date(),
    }),
    news2_inputs: z.object({
      respiratory_rate_bpm: z.number().int().min(4).max(60),
      supplemental_oxygen: z.boolean(),
      consciousness_acvpu: z.enum(['ALERT', 'CONFUSION', 'VOICE', 'PAIN', 'UNRESPONSIVE']),
    }),
    news2_total_score: z.number().int().min(0).max(20),
    triage_tier: z.enum(['GREEN', 'YELLOW', 'RED']),
    notes: z.string().max(2000).optional(),
  })
  .passthrough();

export type EncounterPayloadInput = z.infer<typeof encounterPayloadSchema>;

const auditRoleEnum = z.enum(['ADMIN', 'DOCTOR', 'CAREGIVER', 'PATIENT']);

export const listAuditLogsValidation = {
  query: z.object({
    role: auditRoleEnum.optional(),
    actionType: z.string().trim().min(1).max(64).optional(),
    targetTable: z.string().trim().min(1).max(64).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
};

export type ListAuditLogsQueryInput = z.infer<typeof listAuditLogsValidation.query>;

const rejectionReasonEnum = z.enum([
  'INVALID_ECDSA_SIG',
  'REVOKED_DEVICE',
  'STALE_RULESET',
  'CLOCK_SKEW',
  'SCORE_MISMATCH',
  'INVALID_PAYLOAD',
]);

export const listGatewayRejectionsValidation = {
  query: z.object({
    facilityId: z.string().uuid().optional(),
    reason: rejectionReasonEnum.optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(500).default(50),
  }),
};

export type ListGatewayRejectionsQueryInput = z.infer<typeof listGatewayRejectionsValidation.query>;
