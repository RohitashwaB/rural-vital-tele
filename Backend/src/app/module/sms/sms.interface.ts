export interface DispatchSmsInput {
  patient_id: string;
  encounter_id?: string;
  prescription_id?: string;
  template_code: string;
  language?: 'BN' | 'EN';
}

export interface SmsLogView {
  smsLogId: string;
  patientId: string;
  encounterId: string | null;
  prescriptionId: string | null;
  templateCode: string;
  language: 'BN' | 'EN';
  maskedPhonePreview: string;
  opaqueRefCode: string;
  gatewayProvider: string;
  gatewayMessageId: string | null;
  segmentCount: number;
  deliveryStatus:
    | 'QUEUED'
    | 'SENT_TO_GATEWAY'
    | 'DELIVERED'
    | 'FAILED'
    | 'BLOCKED_NO_CONSENT';
  failureReason: string | null;
  queuedAt: Date;
  deliveredAt: Date | null;
}

export interface SmsTemplateView {
  templateId: string;
  templateCode: string;
  language: string;
  bodyTemplate: string;
  encodingType: string;
  charCount: number;
  segmentCount: number;
  isActive: boolean;
}
