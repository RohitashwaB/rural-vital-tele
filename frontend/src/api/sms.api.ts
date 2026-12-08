import { apiClient } from '@/lib/apiClient';
import type { SmsTemplate, SmsLog } from '@/types';

export const smsApi = {
  listTemplates: () => apiClient.get<SmsTemplate[]>('/sms/templates'),

  dispatchSms: (data: { patientId: string; encounterId?: string; prescriptionId?: string; templateCode: string; language?: 'BN' | 'EN' }) =>
    apiClient.post<SmsLog>('/sms/dispatch', {
      patient_id: data.patientId,
      encounter_id: data.encounterId,
      prescription_id: data.prescriptionId,
      template_code: data.templateCode,
      language: data.language,
    }),

  getDispatchLogs: (params?: { patientId?: string; status?: 'QUEUED' | 'SENT_TO_GATEWAY' | 'DELIVERED' | 'FAILED' | 'BLOCKED_NO_CONSENT'; page?: number; limit?: number }) =>
    apiClient.get<SmsLog[]>('/sms/logs', { params }),
};