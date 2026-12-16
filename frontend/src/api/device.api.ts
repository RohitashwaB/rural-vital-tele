import { apiClient } from '@/lib/apiClient';
import type { Device, DeviceEnrollData } from '@/types';
import { cacheJWKS } from '@/lib/offlineJwksCache';

export const deviceApi = {
  getJWKS: async () => {
    const response = await fetch('/.well-known/jwks.json', { credentials: 'include' });
    if (!response.ok) {
      throw new Error(`JWKS fetch failed (${response.status})`);
    }
    const raw = (await response.json()) as {
      keys?: JsonWebKey[];
      revoked_kids?: string[];
      data?: { keys?: JsonWebKey[]; revoked_kids?: string[] };
    };
    const keys = raw.keys ?? raw.data?.keys ?? [];
    const revokedKids = raw.revoked_kids ?? raw.data?.revoked_kids ?? [];
    await cacheJWKS(keys);
    return { keys, revoked_kids: revokedKids };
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