import { apiClient } from '@/lib/apiClient';
import type { User, Facility, UserProvisionData, PaginatedResponse } from '@/types';

export const userApi = {
  listUsers: (params?: { role?: string; facilityId?: string; page?: number; limit?: number; search?: string }) =>
    apiClient.get<PaginatedResponse<User>>('/users', { params }),

  createUser: (data: UserProvisionData) => apiClient.post<User>('/users', data),

  getUser: (id: string) => apiClient.get<User>(`/users/${id}`),

  updateUser: (id: string, data: Partial<UserProvisionData>) => apiClient.patch<User>(`/users/${id}`, data),

  deactivateUser: (id: string) => apiClient.patch<User>(`/users/${id}`, { isActive: false }),

  listFacilities: () => apiClient.get<Facility[]>('/facilities'),

  getFacility: (id: string) => apiClient.get<Facility>(`/facilities/${id}`),

  getMe: () => apiClient.get<User>('/users/me'),
};