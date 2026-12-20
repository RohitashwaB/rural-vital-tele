import { z } from 'zod';

const sexEnum = z.enum(['MALE', 'FEMALE', 'OTHER', 'UNKNOWN']);
const bloodGroupEnum = z.enum([
  'A_POS',
  'A_NEG',
  'B_POS',
  'B_NEG',
  'AB_POS',
  'AB_NEG',
  'O_POS',
  'O_NEG',
  'UNKNOWN',
]);
const ownershipEnum = z.enum(['PERSONAL', 'SHARED_HOUSEHOLD', 'NONE']);
const languageEnum = z.enum(['BN', 'EN']);

const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{7,14}$/, 'must be an E.164 phone number, e.g. +8801700000000');

export const createPatientValidation = {
  body: z.object({
    patient_id: z.string().uuid().optional(),
    full_name: z.string().trim().min(2).max(160),
    date_of_birth: z.coerce
      .date()
      .refine((value) => value.getTime() <= Date.now(), 'date_of_birth cannot be in the future'),
    sex: sexEnum,
    blood_group: bloodGroupEnum.optional(),
    phone_e164: phoneSchema,
    village_name: z.string().trim().min(1).max(120),
    upazila: z.string().trim().min(1).max(96),
    emergency_contact_phone: phoneSchema.optional(),
    nid_or_brn: z
      .string()
      .trim()
      .min(6)
      .max(32)
      .regex(/^[0-9A-Za-z-]+$/, 'nid_or_brn contains invalid characters')
      .optional(),
    sms_consent: z.boolean().optional(),
    phone_ownership: ownershipEnum.optional(),
    sms_language: languageEnum.optional(),
    sms_pin: z
      .string()
      .regex(/^\d{4}$/, 'sms_pin must be exactly 4 digits')
      .optional(),
    registered_facility_id: z.string().uuid().optional(),
    card: z
      .object({
        nfc_uid_hex: z
          .string()
          .trim()
          .regex(/^[0-9A-Fa-f]{8,32}$/, 'nfc_uid_hex must be 8-32 hex characters'),
        qr_serial_code: z.string().trim().min(4).max(64),
      })
      .optional(),
  }),
};

export const listPatientsValidation = {
  query: z.object({
    cardUid: z.string().trim().min(4).max(64).optional(),
    phone: z.string().trim().min(8).max(20).optional(),
    search: z.string().trim().min(1).max(120).optional(),
    facility_id: z.string().uuid().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
};

export const patientIdValidation = {
  params: z.object({ id: z.string().uuid() }),
};

export const smsPrefsValidation = {
  params: z.object({ id: z.string().uuid() }),
  body: z
    .object({
      sms_consent: z.boolean().optional(),
      phone_ownership: ownershipEnum.optional(),
      sms_language: languageEnum.optional(),
      sms_pin: z.union([z.string().regex(/^\d{4}$/, 'sms_pin must be exactly 4 digits'), z.null()]).optional(),
      emergency_contact_phone: z.union([phoneSchema, z.null()]).optional(),
    })
    .refine(
      (value) =>
        value.sms_consent !== undefined ||
        value.phone_ownership !== undefined ||
        value.sms_language !== undefined ||
        value.sms_pin !== undefined ||
        value.emergency_contact_phone !== undefined,
      { message: 'At least one SMS preference field must be provided' },
    ),
};

export const updatePatientValidation = {
  params: z.object({ id: z.string().uuid() }),
  body: z
    .object({
      full_name: z.string().trim().min(2).max(160).optional(),
      date_of_birth: z.coerce.date().optional(),
      sex: sexEnum.optional(),
      blood_group: bloodGroupEnum.optional(),
      phone_e164: phoneSchema.optional(),
      village_name: z.string().trim().min(1).max(120).optional(),
      upazila: z.string().trim().min(1).max(96).optional(),
      emergency_contact_phone: z.union([phoneSchema, z.null()]).optional(),
    })
    .refine(
      (value) =>
        value.full_name !== undefined ||
        value.date_of_birth !== undefined ||
        value.sex !== undefined ||
        value.blood_group !== undefined ||
        value.phone_e164 !== undefined ||
        value.village_name !== undefined ||
        value.upazila !== undefined ||
        value.emergency_contact_phone !== undefined,
      { message: 'At least one patient field must be provided' },
    ),
};


export type ListPatientsQueryInput = z.infer<typeof listPatientsValidation.query>;
