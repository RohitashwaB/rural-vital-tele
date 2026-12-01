import { z } from 'zod';

export const userProvisionSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  name: z.string().min(2, 'Name must be at least 2 characters'),
  role: z.enum(['ADMIN', 'DOCTOR', 'CAREGIVER', 'PATIENT']),
  facilityId: z.string().min(1, 'Facility is required'),
  bmdcRegNo: z.string().optional(),
  phone: z.string().optional(),
}).refine((data) => data.role !== 'DOCTOR' || (data.bmdcRegNo && data.bmdcRegNo.length >= 6), {
  message: 'BMDC registration number is required for doctors (min 6 characters)',
  path: ['bmdcRegNo'],
});

export const deviceEnrollSchema = z.object({
  kid: z.string().min(1, 'Key ID is required'),
  publicKey: z.string().min(100, 'Public key (JWK) is required'),
  facilityId: z.string().min(1, 'Facility is required'),
  name: z.string().min(2, 'Device name is required'),
});

export const rulesetThresholdSchema = z.object({
  spo2: z.object({
    red: z.number().min(0).max(100),
    yellow: z.tuple([z.number().min(0).max(100), z.number().min(0).max(100)]),
    green: z.number().min(0).max(100),
  }),
  hr: z.object({
    red: z.tuple([z.number().min(30).max(250), z.number().min(30).max(250)]),
    yellow: z.array(z.tuple([z.number().min(30).max(250), z.number().min(30).max(250)])).min(1),
    green: z.tuple([z.number().min(30).max(250), z.number().min(30).max(250)]),
  }),
  temp: z.object({
    red: z.tuple([z.number().min(30).max(45), z.number().min(30).max(45)]),
    yellow: z.array(z.tuple([z.number().min(30).max(45), z.number().min(30).max(45)])).min(1),
    green: z.tuple([z.number().min(30).max(45), z.number().min(30).max(45)]),
  }),
  bpSys: z.object({
    red: z.tuple([z.number().min(50).max(300), z.number().min(50).max(300)]),
    yellow: z.array(z.tuple([z.number().min(50).max(300), z.number().min(50).max(300)])).min(1),
    green: z.tuple([z.number().min(50).max(300), z.number().min(50).max(300)]),
  }),
  rr: z.object({
    red: z.tuple([z.number().min(0).max(60), z.number().min(0).max(60)]),
    yellow: z.array(z.tuple([z.number().min(0).max(60), z.number().min(0).max(60)])).min(1),
    green: z.tuple([z.number().min(0).max(60), z.number().min(0).max(60)]),
  }),
  acvpu: z.object({
    red: z.array(z.enum(['A', 'C', 'V', 'P', 'U'])).min(1),
    yellow: z.array(z.enum(['A', 'C', 'V', 'P', 'U'])).min(1),
    green: z.array(z.enum(['A', 'C', 'V', 'P', 'U'])).min(1),
  }),
  o2Therapy: z.object({
    red: z.boolean(),
    yellow: z.boolean(),
    green: z.boolean(),
  }),
});

export const smsTemplateSchema = z.object({
  type: z.enum(['REFERRAL_URGENT', 'RX_READY', 'APPOINTMENT_REMINDER']),
  language: z.enum(['EN', 'BN']),
  content: z.string().min(1, 'Content is required'),
  maxChars: z.number().positive(),
  encoding: z.enum(['GSM-7', 'UCS-2']),
  isActive: z.boolean().default(true),
});

export type UserProvisionInput = z.infer<typeof userProvisionSchema>;
export type DeviceEnrollInput = z.infer<typeof deviceEnrollSchema>;
export type RulesetThresholdInput = z.infer<typeof rulesetThresholdSchema>;
export type SmsTemplateInput = z.infer<typeof smsTemplateSchema>;