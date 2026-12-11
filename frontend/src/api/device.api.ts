import { apiClient } from '@/lib/apiClient';
import type { Device, DeviceEnrollData } from '@/types';
import { cacheJWKS } from '@/lib/offlineJwksCache';

export const deviceApi = {
  getJWKS: async () => {
    const data = await apiClient.get<{ keys: JsonWebKey[]; revoked_kids: string[] }>('/.well-known/jwks.json');
    await cacheJWKS(data.keys);
    return data;
  },

  enrollDevice: (data: DeviceEnrollData) =>
    apiClient.post<Device>('/devices', {
      hardware_serial: data.hardwareSerial,
      assigned_facility_id: data.facilityId,
      public_key_pem: data.publicKeyPem,
      firmware_version: data.firmwareVersion,
    }),

  revokeDevice: (id: string, reason: string) => apiClient.post<Device>(`/devices/${id}/revoke`, { reason }),

  listDevices: (params?: { status?: 'ACTIVE' | 'SUSPENDED' | 'REVOKED'; facilityId?: string; page?: number; limit?: number }) =>
    apiClient.get<Device[]>('/devices', { params }),

  verifyPayload: (deviceId: string, cborPayload: string, signature: string, payloadSha256?: string) =>
    apiClient.post<{ valid: boolean; digest: string; deviceStatus: string; revokedAt: string | null; reason?: string }>('/verify', { device_id: deviceId, cbor_payload_b64: cborPayload, ecdsa_sig_raw_hex: signature, payload_sha256_hex: payloadSha256 }),
};