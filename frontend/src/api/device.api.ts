import { apiClient } from '@/lib/apiClient';
import type { Device, DeviceEnrollData, PaginatedResponse } from '@/types';

export const deviceApi = {
  getJWKS: () => apiClient.get<{ keys: JsonWebKey[]; revoked_kids: string[] }>('/.well-known/jwks.json'),

  enrollDevice: (data: DeviceEnrollData) => apiClient.post<Device>('/devices', data),

  revokeDevice: (id: string, reason: string) => apiClient.post<Device>(`/devices/${id}/revoke`, { reason }),

  listDevices: (params?: { status?: 'ACTIVE' | 'SUSPENDED' | 'REVOKED'; facilityId?: string; page?: number; limit?: number }) =>
    apiClient.get<PaginatedResponse<Device>>('/devices', { params }),

  verifyPayload: (deviceId: string, cborPayload: string, signature: string, payloadSha256?: string) =>
    apiClient.post<{ valid: boolean; digest: string; deviceStatus: string; revokedAt: string | null; reason?: string }>('/verify', { device_id: deviceId, cbor_payload_b64: cborPayload, ecdsa_sig_raw_hex: signature, payload_sha256_hex: payloadSha256 }),
};