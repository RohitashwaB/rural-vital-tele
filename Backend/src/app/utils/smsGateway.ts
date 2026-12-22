import crypto from 'node:crypto';
import { config } from '../config';
import { prisma } from '../lib/prisma';
import { enqueueSmsDispatch, isRedisReady, redis, SMS_QUEUE_KEY } from '../lib/redis';
import { AppError } from './AppError';

export type SmsLanguageCode = 'BN' | 'EN';
export type SmsEncodingName = 'UCS2_BN' | 'GSM7_EN';

interface GatewaySendResult {
  provider: string;
  messageId: string;
}

const TEMPLATE_PLACEHOLDERS = ['{ref}', '{facility}'];

export const BUILT_IN_TEMPLATES: Record<string, Record<SmsLanguageCode, string>> = {
  RX_READY: {
    BN: 'আপনার ওষুধ প্রস্তুত। সংগ্রহ কোড: {ref}। Rural Vital Tele।',
    EN: 'Your medicine is ready. Collection code: {ref}. Rural Vital Tele.',
  },
  REFERRAL_URGENT: {
    BN: 'জরুরি রেফারেল। কোড: {ref}। অনুগ্রহ করে এখনই নিকটস্থ স্বাস্থ্য কেন্দ্রে যান।',
    EN: 'Urgent referral. Code: {ref}. Please go to the nearest health facility now.',
  },
  FOLLOWUP: {
    BN: 'আপনার ফলো-আপ পরিদর্শনের সময় হয়েছে। কোড: {ref}।',
    EN: 'Your follow-up visit is due. Code: {ref}.',
  },
};

const GSM7_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?' +
  '¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM7_EXTENSION = '^{}\\[~]|€';

const GSM7_BASIC_SET = new Set(Array.from(GSM7_BASIC));
const GSM7_EXTENSION_SET = new Set(Array.from(GSM7_EXTENSION));

function gsm7Units(body: string): { length: number; isGsm7: boolean } {
  let length = 0;
  for (const char of body) {
    if (GSM7_BASIC_SET.has(char)) {
      length += 1;
    } else if (GSM7_EXTENSION_SET.has(char)) {
      length += 2;
    } else {
      return { length: body.length, isGsm7: false };
    }
  }
  return { length, isGsm7: true };
}

export function analyzeSmsEncoding(body: string): {
  encoding: SmsEncodingName;
  charCount: number;
  segmentCount: number;
} {
  const gsm = gsm7Units(body);

  if (gsm.isGsm7) {
    const segments = gsm.length <= 160 ? 1 : Math.ceil(gsm.length / 153);
    return { encoding: 'GSM7_EN', charCount: gsm.length, segmentCount: segments };
  }

  // UCS-2 counts UTF-16 code units. Bangla text is BMP, so each char is 1 unit.
  const units = body.length;
  const segments = units <= 70 ? 1 : Math.ceil(units / 67);
  return { encoding: 'UCS2_BN', charCount: units, segmentCount: segments };
}

export function renderTemplate(
  template: string,
  vars: { refCode: string; facilityName?: string },
): string {
  let rendered = template.replaceAll('{ref}', vars.refCode);
  rendered = rendered.replaceAll('{facility}', vars.facilityName ?? 'Rural Vital Tele');
  for (const placeholder of TEMPLATE_PLACEHOLDERS) {
    if (rendered.includes(placeholder)) {
      throw new AppError(500, `SMS template still contains unresolved placeholder ${placeholder}`);
    }
  }
  return rendered.trim();
}

/**
 * Zero-PHI guard: refuses to send any body that contains a long digit run
 * (phone/NID) or an obvious patient identifier placeholder.
 */
function assertZeroPhiBody(body: string): void {
  // Phone numbers (9-15 digits) and NIDs (10-17 digits) must never leave the
  // gateway. Opaque reference codes are capped at 8 hex characters so they can
  // never collide with this threshold.
  if (/\d{9,}/.test(body)) {
    throw new AppError(422, 'Refusing to dispatch SMS containing a phone or national ID number');
  }
  if (/\{\{?\s*(patient|name|nid|phone|diagnosis)/i.test(body)) {
    throw new AppError(422, 'Refusing to dispatch SMS containing patient identifiers');
  }
}

export function generateOpaqueRefCode(): string {
  const suffix = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `RVT-${suffix}`;
}

export function hashRecipientPhone(phoneE164: string): string {
  return crypto.createHmac('sha256', config.sms.phoneHashSecret).update(phoneE164).digest('hex');
}

export function maskPhonePreview(phoneE164: string): string {
  const digits = phoneE164.replace(/[^\d+]/g, '');
  if (digits.length <= 6) return '****';
  const prefix = digits.slice(0, Math.max(3, digits.length - 8));
  const suffix = digits.slice(-4);
  return `${prefix}****${suffix}`;
}

async function sendSmsViaGateway(input: {
  to: string;
  body: string;
  encoding: SmsEncodingName;
  clientRef: string;
}): Promise<GatewaySendResult> {
  if (!config.sms.enabled) {
    return {
      provider: 'SIMULATED',
      messageId: `SIM-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.sms.timeoutMs);

  try {
    const response = await fetch(config.sms.baseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.sms.apiKey}`,
        'X-API-KEY': config.sms.apiKey,
      },
      body: JSON.stringify({
        sender_id: config.sms.senderId,
        recipient: input.to,
        message: input.body,
        encoding: input.encoding,
        client_ref: input.clientRef,
      }),
      signal: controller.signal,
    });

    const text = await response.text();
    if (!response.ok) {
      throw new AppError(502, `SMS gateway rejected the request (${response.status})`, text.slice(0, 500));
    }

    let payload: Record<string, unknown> = {};
    try {
      payload = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      payload = {};
    }

    const messageId =
      (payload.message_id as string | undefined) ??
      (payload.gateway_message_id as string | undefined) ??
      (payload.id as string | undefined) ??
      `GW-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

    return { provider: 'BTRC_GATEWAY', messageId };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(502, 'SMS gateway request failed', error instanceof Error ? error.message : error);
  } finally {
    clearTimeout(timeout);
  }
}

export interface ResolvedSmsContent {
  body: string;
  encoding: SmsEncodingName;
  charCount: number;
  segmentCount: number;
  templateId: string | null;
}

/**
 * Single source of truth for SMS rendering: selects the approved template (DB,
 * then built-in fallback), renders it, enforces the Zero-PHI guard and computes
 * the exact encoding/segment counts for the body that will be sent.
 */
export async function resolveSmsContent(input: {
  templateCode: string;
  language: SmsLanguageCode;
  refCode: string;
  facilityName?: string;
}): Promise<ResolvedSmsContent> {
  const record = await prisma.smsTemplate.findFirst({
    where: { template_code: input.templateCode, language: input.language, is_active: true },
  });

  const template =
    record?.body_template ??
    BUILT_IN_TEMPLATES[input.templateCode]?.[input.language] ??
    BUILT_IN_TEMPLATES[input.templateCode]?.[input.language === 'BN' ? 'EN' : 'BN'];

  if (!template) {
    throw new AppError(422, `No SMS template found for ${input.templateCode}/${input.language}`);
  }

  const body = renderTemplate(template, {
    refCode: input.refCode,
    facilityName: input.facilityName,
  });
  assertZeroPhiBody(body);

  const analysis = analyzeSmsEncoding(body);
  return { body, ...analysis, templateId: record?.template_id ?? null };
}

export async function processSmsLog(smsLogId: string): Promise<void> {
  const log = await prisma.smsDispatchLog.findUnique({
    where: { sms_log_id: smsLogId },
    include: { patient: true },
  });

  if (!log || log.delivery_status !== 'QUEUED') return;

  const claimed = await prisma.smsDispatchLog.updateMany({
    where: { sms_log_id: smsLogId, delivery_status: 'QUEUED' },
    data: { delivery_status: 'SENT_TO_GATEWAY' },
  });
  if (claimed.count === 0) return;

  try {
    if (!log.patient.sms_consent || log.patient.phone_ownership === 'NONE') {
      await prisma.smsDispatchLog.update({
        where: { sms_log_id: smsLogId },
        data: {
          delivery_status: 'BLOCKED_NO_CONSENT',
          failure_reason: 'Patient has not granted SMS consent',
        },
      });
      return;
    }

    const language = (log.language ?? log.patient.sms_language) as SmsLanguageCode;
    const content = await resolveSmsContent({
      templateCode: log.template_code,
      language,
      refCode: log.opaque_ref_code,
    });

    const result = await sendSmsViaGateway({
      to: log.patient.phone_e164,
      body: content.body,
      encoding: content.encoding,
      clientRef: log.opaque_ref_code,
    });

    await prisma.smsDispatchLog.update({
      where: { sms_log_id: smsLogId },
      data: {
        gateway_provider: result.provider,
        gateway_message_id: result.messageId,
        delivery_status: 'SENT_TO_GATEWAY',
      },
    });
  } catch (error) {
    await prisma.smsDispatchLog
      .update({
        where: { sms_log_id: smsLogId },
        data: {
          delivery_status: 'FAILED',
          failure_reason: error instanceof Error ? error.message.slice(0, 900) : 'Unknown SMS failure',
        },
      })
      .catch(() => undefined);
  }
}

let workerStarted = false;
let sweepTimer: NodeJS.Timeout | null = null;
let sweepInFlight = false;
let queueLoopRunning = false;
let queueClient: ReturnType<typeof redis.duplicate> | null = null;

async function sweepQueuedSms(): Promise<void> {
  if (sweepInFlight) return;
  sweepInFlight = true;
  try {
    // Recover logs that were claimed but never handed to the gateway (e.g. a crash
    // between claiming and sending) so they are retried instead of sticking.
    await prisma.smsDispatchLog.updateMany({
      where: {
        delivery_status: 'SENT_TO_GATEWAY',
        gateway_message_id: null,
        queued_at: { lt: new Date(Date.now() - 2 * 60 * 1000) },
      },
      data: { delivery_status: 'QUEUED' },
    });

    const pending = await prisma.smsDispatchLog.findMany({
      where: { delivery_status: 'QUEUED' },
      orderBy: { queued_at: 'asc' },
      take: 10,
      select: { sms_log_id: true },
    });

    for (const entry of pending) {
      await processSmsLog(entry.sms_log_id).catch((error) => {
        console.error('[sms-worker] failed to process', entry.sms_log_id, error);
      });
    }
  } finally {
    sweepInFlight = false;
  }
}

async function consumeRedisQueue(): Promise<void> {
  if (queueLoopRunning) return;
  queueLoopRunning = true;

  try {
    if (!isRedisReady()) {
      setTimeout(() => {
        queueLoopRunning = false;
        void consumeRedisQueue();
      }, 10_000).unref?.();
      return;
    }

    queueClient = redis.duplicate({ maxRetriesPerRequest: null });
    queueClient.on('error', () => undefined);
    if (queueClient.status === 'wait') await queueClient.connect();

    while (workerStarted) {
      try {
        const item = await queueClient.brpop(SMS_QUEUE_KEY, 5);
        if (!item) continue;
        await processSmsLog(item[1]);
      } catch (error) {
        if (!workerStarted) break;
        console.error('[sms-worker] queue consumer error', error);
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
    }
  } finally {
    queueLoopRunning = false;
    if (queueClient) {
      queueClient.disconnect();
      queueClient = null;
    }
  }
}

export function startSmsWorker(): void {
  if (workerStarted) return;
  workerStarted = true;

  sweepTimer = setInterval(() => {
    void sweepQueuedSms().catch((error) => console.error('[sms-worker] sweep failed', error));
  }, 5000);
  sweepTimer.unref?.();

  void consumeRedisQueue();
  void sweepQueuedSms().catch(() => undefined);
}

export async function stopSmsWorker(): Promise<void> {
  workerStarted = false;
  if (sweepTimer) {
    clearInterval(sweepTimer);
    sweepTimer = null;
  }
  if (queueClient) {
    queueClient.disconnect();
    queueClient = null;
  }
}

export { enqueueSmsDispatch };
