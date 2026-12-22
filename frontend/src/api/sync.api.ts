import { apiClient } from '@/lib/apiClient';
import type { AuditLog } from '@/types';

export const syncApi = {
  getAuditLogs: (params?: { role?: string; actionType?: string; targetTable?: string; page?: number; limit?: number }) =>
    apiClient.getPaginated<AuditLog>('/audit/logs', { params }),

  getGatewayRejections: (params?: { facilityId?: string; reason?: string; page?: number; limit?: number }) =>
    apiClient.getPaginated<{ rejectionId: string; deviceId: string | null; encounterUuid: string; rejectionReason: string; rawPayloadHash: string; clientIp: string | null; rejectedAt: string }>('/audit/gateway-rejections', { params }),
};