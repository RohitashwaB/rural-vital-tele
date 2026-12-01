import { apiClient } from '@/lib/apiClient';
import type { SmsTemplate, SmsDispatchRequest, SmsDispatchLog, SmsAuditLog } from '@/types';
import { SMS_CHAR_LIMITS, SMS_ENCODING } from '@/types/sms.types';

function enrichTemplateData(data: { type: string; language: 'EN' | 'BN'; content: string }) {
  return {
    ...data,
    maxChars: SMS_CHAR_LIMITS[data.language],
    encoding: SMS_ENCODING[data.language],
    isActive: true,
  };
}

export const smsApi = {
  listTemplates: (params?: { type?: string; language?: string; isActive?: boolean }) =>
    apiClient.get<SmsTemplate[]>('/sms/templates', { params }),

  createTemplate: (data: { type: string; language: 'EN' | 'BN'; content: string }) =>
    apiClient.post<SmsTemplate>('/sms/templates', enrichTemplateData(data)),

  updateTemplate: (id: string, data: Partial<{ type: string; language: 'EN' | 'BN'; content: string }>) =>
    apiClient.patch<SmsTemplate>(`/sms/templates/${id}`, enrichTemplateData(data as { type: string; language: 'EN' | 'BN'; content: string })),

  deleteTemplate: (id: string) => apiClient.delete(`/sms/templates/${id}`),

  dispatchSms: (data: SmsDispatchRequest) => apiClient.post<SmsDispatchLog>('/sms/dispatch', data),

  getDispatchLogs: (params?: {
    templateId?: string;
    status?: string;
    patientUid?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  }) => apiClient.get<{ logs: SmsDispatchLog[]; total: number }>('/sms/audit-logs', { params }),

  getAuditLogs: (params?: { action?: string; targetType?: string; from?: string; to?: string; page?: number; limit?: number }) =>
    apiClient.get<{ logs: SmsAuditLog[]; total: number }>('/sms/audit-logs', { params }),
};