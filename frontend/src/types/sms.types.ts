export type SmsTemplateType = 'REFERRAL_URGENT' | 'RX_READY' | 'APPOINTMENT_REMINDER';

export interface SmsTemplate {
  id: string;
  type: SmsTemplateType;
  language: 'EN' | 'BN';
  content: string;
  maxChars: number;
  encoding: 'GSM-7' | 'UCS-2';
  isActive: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface SmsDispatchRequest {
  templateId: string;
  recipientPhone: string;
  patientUid: string;
  referralId?: string;
  prescriptionId?: string;
  variables: Record<string, string>;
}

export interface SmsDispatchLog {
  id: string;
  templateId: string;
  templateType: SmsTemplateType;
  recipientPhone: string;
  patientUid: string;
  referralId?: string;
  prescriptionId?: string;
  content: string;
  status: 'QUEUED' | 'SENT' | 'DELIVERED' | 'FAILED' | 'EXPIRED';
  dlrStatus?: 'DELIVERED' | 'FAILED' | 'EXPIRED' | 'UNKNOWN';
  dlrReceivedAt?: string;
  errorCode?: string;
  errorMessage?: string;
  sentAt: string;
  createdAt: string;
}

export interface SmsAuditLog {
  id: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'DISPATCH' | 'TEMPLATE_CHANGE';
  performedBy: string;
  performedByRole: 'ADMIN' | 'DOCTOR';
  targetType: 'TEMPLATE' | 'DISPATCH';
  targetId: string;
  changes?: Record<string, { from: unknown; to: unknown }>;
  timestamp: string;
  ipAddress?: string;
}

export const SMS_CHAR_LIMITS = {
  EN: 160,
  BN: 70,
} as const;

export const SMS_ENCODING = {
  EN: 'GSM-7' as const,
  BN: 'UCS-2' as const,
};

export function validateSmsContent(content: string, language: 'EN' | 'BN'): { valid: boolean; charCount: number; encoding: string } {
  const limit = SMS_CHAR_LIMITS[language];
  const encoding = SMS_ENCODING[language];
  const charCount = encoding === 'UCS-2' ? [...content].length : content.length;
  return {
    valid: charCount <= limit,
    charCount,
    encoding,
  };
}