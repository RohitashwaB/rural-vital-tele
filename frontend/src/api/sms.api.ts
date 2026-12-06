import { apiClient } from '@/lib/apiClient';
import type { SmsTemplate, SmsLog, PaginatedResponse } from '@/types';

export const smsApi = {
  listTemplates: () => apiClient.get<SmsTemplate[]>('/sms/templates'),

  dispatchSms: (data: { patientId: string; encounterId?: string; prescriptionId?: string; templateCode: string; language?: 'BN' | 'EN' }) =>
    apiClient.post<SmsLog>('/sms/dispatch', data),

  getDispatchLogs: (params?: { patientId?: string; status?: 'QUEUED' | 'SENT_TO_GATEWAY' | 'DELIVERED' | 'FAILED' | 'BLOCKED_NO_CONSENT'; page?: number; limit?: number }) =>
    apiClient.get<PaginatedResponse<SmsLog>>('/sms/logs', { params }),
};