import crypto from 'node:crypto';
import { Prisma } from '../../../generated/prisma/client';
import { prisma } from '../../lib/prisma';
import { config } from '../../config';
import { AppError } from '../../utils/AppError';
import { writeClinicalAudit } from '../../middleware/auditLogger';
import type { AuthenticatedUser } from '../../middleware/checkAuth';
import {
  enqueueSmsDispatch,
  generateOpaqueRefCode,
  hashRecipientPhone,
  maskPhonePreview,
  resolveSmsContent,
} from '../../utils/smsGateway';
import type { DispatchSmsInput, SmsLogView, SmsTemplateView } from './sms.interface';

function toSmsLogView(log: {
  sms_log_id: string;
  patient_id: string;
  encounter_id: string | null;
  prescription_id: string | null;
  template_code: string;
  language: string;
  masked_phone_preview: string;
  opaque_ref_code: string;
  gateway_provider: string;
  gateway_message_id: string | null;
  segment_count: number;
  delivery_status: SmsLogView['deliveryStatus'];
  failure_reason: string | null;
  queued_at: Date;
  delivered_at: Date | null;
}): SmsLogView {
  return {
    smsLogId: log.sms_log_id,
    patientId: log.patient_id,
    encounterId: log.encounter_id,
    prescriptionId: log.prescription_id,
    templateCode: log.template_code,
    language: log.language as 'BN' | 'EN',
    maskedPhonePreview: log.masked_phone_preview,
    opaqueRefCode: log.opaque_ref_code,
    gatewayProvider: log.gateway_provider,
    gatewayMessageId: log.gateway_message_id,
    segmentCount: log.segment_count,
    deliveryStatus: log.delivery_status,
    failureReason: log.failure_reason,
    queuedAt: log.queued_at,
    deliveredAt: log.delivered_at,
  };
}

async function assertSmsPatientAccess(
  patient: { patient_id: string; registered_facility_id: string },
  actor: AuthenticatedUser,
): Promise<void> {
  if (actor.role === 'ADMIN') return;
  if (!actor.facilityId) throw new AppError(403, 'Staff account is not assigned to a facility');

  if (patient.registered_facility_id === actor.facilityId) return;

  if (actor.role === 'DOCTOR') {
    const referral = await prisma.referral.findFirst({
      where: {
        patient_id: patient.patient_id,
        to_facility_id: actor.facilityId,
        status: { in: ['OPEN', 'IN_CONSULTATION', 'REASSIGNED'] },
      },
      select: { referral_id: true },
    });
    if (referral) return;
  }

  throw new AppError(403, 'Patient is outside your facility scope');
}

export async function dispatchSms(
  input: DispatchSmsInput,
  actor: AuthenticatedUser,
): Promise<SmsLogView> {
  const patient = await prisma.patient.findUnique({ where: { patient_id: input.patient_id } });
  if (!patient) throw new AppError(404, 'Patient not found');

  await assertSmsPatientAccess(patient, actor);

  if (input.encounter_id) {
    const encounter = await prisma.encounter.findUnique({
      where: { encounter_id: input.encounter_id },
      select: { patient_id: true },
    });
    if (!encounter || encounter.patient_id !== patient.patient_id) {
      throw new AppError(422, 'encounter_id does not belong to this patient');
    }
  }

  if (input.prescription_id) {
    const prescription = await prisma.prescription.findUnique({
      where: { prescription_id: input.prescription_id },
      select: { patient_id: true },
    });
    if (!prescription || prescription.patient_id !== patient.patient_id) {
      throw new AppError(422, 'prescription_id does not belong to this patient');
    }
  }

  const language = input.language ?? (patient.sms_language as 'BN' | 'EN');
  const refCode = generateOpaqueRefCode();
  const content = await resolveSmsContent({
    templateCode: input.template_code,
    language,
    refCode,
  });

  const consent = patient.sms_consent && patient.phone_ownership !== 'NONE';

  const created = await prisma.smsDispatchLog.create({
    data: {
      patient_id: patient.patient_id,
      encounter_id: input.encounter_id ?? null,
      prescription_id: input.prescription_id ?? null,
      triggered_by_user_id: actor.userId,
      template_code: input.template_code,
      language,
      recipient_phone_hash: hashRecipientPhone(patient.phone_e164),
      masked_phone_preview: maskPhonePreview(patient.phone_e164),
      opaque_ref_code: refCode,
      gateway_provider: config.sms.enabled ? 'BTRC_GATEWAY' : 'SIMULATED',
      segment_count: content.segmentCount,
      delivery_status: consent ? 'QUEUED' : 'BLOCKED_NO_CONSENT',
      failure_reason: consent
        ? null
        : `${content.templateId ? 'Template' : 'Fallback template'} blocked: patient SMS consent not granted`,
    },
  });

  await writeClinicalAudit({
    actorUserId: actor.userId,
    actorRole: actor.role,
    actionType: 'SMS_DISPATCH_REQUEST',
    targetSchema: 'sync_audit',
    targetTable: 'sms_dispatch_logs',
    targetRecordId: created.sms_log_id,
    metadata: {
      templateCode: input.template_code,
      language,
      allowed: consent,
    },
  });

  if (consent) {
    await enqueueSmsDispatch(created.sms_log_id);
  }

  return toSmsLogView(created);
}

export async function listSmsLogs(
  query: { patientId?: string; status?: SmsLogView['deliveryStatus']; page: number; limit: number },
  actor: AuthenticatedUser,
): Promise<{ logs: SmsLogView[]; total: number; page: number; limit: number }> {
  let patientScope: string | undefined;

  if (actor.role === 'ADMIN') {
    patientScope = query.patientId;
  } else {
    if (!actor.facilityId) throw new AppError(403, 'Staff account is not assigned to a facility');
    if (query.patientId) {
      const patient = await prisma.patient.findUnique({
        where: { patient_id: query.patientId },
        select: { patient_id: true, registered_facility_id: true },
      });
      if (!patient) throw new AppError(404, 'Patient not found');
      await assertSmsPatientAccess(patient, actor);
      patientScope = query.patientId;
    }
  }

  const facilityFilter: Prisma.SmsDispatchLogWhereInput =
    actor.role === 'ADMIN'
      ? {}
      : actor.role === 'DOCTOR'
        ? {
            patient: {
              OR: [
                { registered_facility_id: actor.facilityId! },
                {
                  referrals: {
                    some: {
                      to_facility_id: actor.facilityId!,
                      status: { in: ['OPEN', 'IN_CONSULTATION', 'REASSIGNED'] },
                    },
                  },
                },
              ],
            },
          }
        : { patient: { registered_facility_id: actor.facilityId! } };

  const where: Prisma.SmsDispatchLogWhereInput = {
    ...(patientScope ? { patient_id: patientScope } : {}),
    ...(query.status ? { delivery_status: query.status } : {}),
    ...(patientScope ? {} : facilityFilter),
  };

  const [logs, total] = await prisma.$transaction([
    prisma.smsDispatchLog.findMany({
      where,
      orderBy: { queued_at: 'desc' },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.smsDispatchLog.count({ where }),
  ]);

  return {
    logs: logs.map(toSmsLogView),
    total,
    page: query.page,
    limit: query.limit,
  };
}

export async function listTemplates(): Promise<SmsTemplateView[]> {
  const templates = await prisma.smsTemplate.findMany({
    where: { is_active: true },
    orderBy: [{ template_code: 'asc' }, { language: 'asc' }],
  });

  return templates.map((template) => ({
    templateId: template.template_id,
    templateCode: template.template_code,
    language: template.language,
    bodyTemplate: template.body_template,
    encodingType: template.encoding_type,
    charCount: template.char_count,
    segmentCount: template.segment_count,
    isActive: template.is_active,
  }));
}

export function verifyGatewayCallbackSecret(provided: string | undefined): void {
  const secret = config.sms.callbackSecret || config.sms.apiKey;
  if (!secret) {
    throw new AppError(503, 'SMS gateway callback authentication is not configured');
  }
  if (!provided) throw new AppError(401, 'Missing gateway callback secret');

  const expected = Buffer.from(secret);
  const actual = Buffer.from(provided);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    throw new AppError(401, 'Invalid gateway callback secret');
  }
}

export async function handleDeliveryCallback(input: {
  gateway_message_id: string;
  status: 'DELIVERED' | 'FAILED';
  failure_reason?: string;
  delivered_at?: Date;
}): Promise<SmsLogView> {
  const log = await prisma.smsDispatchLog.findUnique({
    where: { gateway_message_id: input.gateway_message_id },
  });
  if (!log) throw new AppError(404, 'Unknown gateway_message_id');

  const updated = await prisma.smsDispatchLog.update({
    where: { sms_log_id: log.sms_log_id },
    data: {
      delivery_status: input.status,
      failure_reason: input.status === 'FAILED' ? (input.failure_reason ?? 'Gateway reported failure') : null,
      delivered_at: input.status === 'DELIVERED' ? (input.delivered_at ?? new Date()) : null,
    },
  });

  return toSmsLogView(updated);
}
