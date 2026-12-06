import { apiClient } from '@/lib/apiClient';
import type { VerificationResult, PaginatedResponse, AuditLog } from '@/types';

export const syncApi = {
  pullDelta: (params?: { since?: string; since_patients?: string; since_cards?: string; since_encounters?: string; since_referrals?: string; since_prescriptions?: string; limit?: number; facilityId?: string }) =>
    apiClient.get('/sync/pull', { params }),

  verifyOfflinePayload: (deviceId: string, cborPayload: string, signature: string, payloadSha256?: string) =>
    apiClient.post<VerificationResult>('/verify', { device_id: deviceId, cbor_payload_b64: cborPayload, ecdsa_sig_raw_hex: signature, payload_sha256_hex: payloadSha256 }),

  pushMutations: (clientDeviceUuid: string, encounters: Array<{ encounter_id?: string; uuid?: string; device_id?: string; cbor_payload_b64?: string; cbor_b64?: string; payload_sha256_hex?: string; ecdsa_sig_raw_hex?: string; sig_b64?: string; sig_hex?: string; recorded_at_rtc?: string; ruleset_id?: string }>) =>
    apiClient.post('/sync/push', { client_device_uuid: clientDeviceUuid, encounters }),

  getAuditLogs: (params?: { role?: string; actionType?: string; targetTable?: string; page?: number; limit?: number }) =>
    apiClient.get<PaginatedResponse<AuditLog>>('/audit/logs', { params }),

  getGatewayRejections: (params?: { facilityId?: string; reason?: string; page?: number; limit?: number }) =>
    apiClient.get<PaginatedResponse<{ rejectionId: string; deviceId: string | null; encounterUuid: string; rejectionReason: string; rawPayloadHash: string; clientIp: string | null; rejectedAt: string }>>('/audit/gateway-rejections', { params }),

  getHealth: () => apiClient.get<{ status: string; database: string; redis: string; websocketClients: number; memory: { rssMb: number; heapUsedMb: number }; uptimeSeconds: number; timestamp: string }>('/healthz'),
};