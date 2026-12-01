import { apiClient } from '@/lib/apiClient';
import type { Device, DeviceEnrollData } from '@/types';

export const deviceApi = {
  getJWKS: () => apiClient.get<{ keys: JsonWebKey[] }>('/.well-known/jwks.json'),

  enrollDevice: (data: DeviceEnrollData) => apiClient.post<Device>('/devices', data),

  revokeDevice: (id: string, reason: string) => apiClient.post<Device>(`/devices/${id}/revoke`, { reason }),

  listDevices: (params?: { facilityId?: string; status?: string }) =>
    apiClient.get<Device[]>('/devices', { params }),
};