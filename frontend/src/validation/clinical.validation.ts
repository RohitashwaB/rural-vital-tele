import { z } from 'zod';

export const vitalsSchema = z.object({
  spo2: z.number().min(0).max(100),
  hr: z.number().min(30).max(250),
  temp: z.number().min(30).max(45),
  bpSys: z.number().min(50).max(300),
  bpDia: z.number().min(30).max(200),
  rr: z.number().min(0).max(60),
  acvpu: z.enum(['A', 'C', 'V', 'P', 'U']),
  o2Therapy: z.boolean(),
});

export const cborPayloadSchema = z.object({
  patient_uid: z.string().min(1),
  vitals: vitalsSchema,
  timestamp: z.number().positive(),
  kid: z.string().min(1),
  sig: z.instanceof(Uint8Array).refine((v) => v.length === 64, 'Signature must be 64 bytes'),
});

export const news2InputsSchema = z.object({
  spo2: z.number().min(0).max(100),
  hr: z.number().min(30).max(250),
  temp: z.number().min(30).max(45),
  bpSys: z.number().min(50).max(300),
  rr: z.number().min(0).max(60),
  acvpu: z.enum(['A', 'C', 'V', 'P', 'U']),
  o2Therapy: z.boolean(),
});

export type VitalsInput = z.infer<typeof vitalsSchema>;
export type CborPayloadInput = z.infer<typeof cborPayloadSchema>;
export type News2Inputs = z.infer<typeof news2InputsSchema>;