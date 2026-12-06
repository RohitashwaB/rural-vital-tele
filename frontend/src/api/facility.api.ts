import { apiClient } from '@/lib/apiClient';
import type { Facility, PaginatedResponse } from '@/types';

export const facilityApi = {
  listFacilities: (params?: { tierLevel?: string; search?: string; page?: number; limit?: number }) =>
    apiClient.get<PaginatedResponse<Facility>>('/facilities', { params }),

  getFacility: (id: string) => apiClient.get<Facility>(`/facilities/${id}`),
};