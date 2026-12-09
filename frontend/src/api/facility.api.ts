import { apiClient } from '@/lib/apiClient';
import type { Facility } from '@/types';

export const facilityApi = {
  listFacilities: (params?: { tierLevel?: string; search?: string; page?: number; limit?: number }) =>
    apiClient.get<Facility[]>('/facilities', { params }),

  getFacility: (id: string) => apiClient.get<Facility>(`/facilities/${id}`),
};