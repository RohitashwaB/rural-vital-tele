import { apiClient } from '@/lib/apiClient';
import type { User, Facility, UserProvisionData } from '@/types';

export const userApi = {
  listUsers: (params?: { role?: string; facilityId?: string; page?: number; limit?: number; search?: string }) =>
    apiClient.get<User[]>('/users', { params }),

  createUser: (data: UserProvisionData) =>
    apiClient.post<User>('/users', {
      full_name: data.fullName,
      phone_e164: data.phoneE164,
      username: data.username,
      email: data.email,
      role: data.role,
      facility_id: data.facilityId,
      bmdc_reg_no: data.bmdcRegNo,
      password: data.password,
    }),

  getUser: (id: string) => apiClient.get<User>(`/users/${id}`),

  updateUser: (id: string, data: Partial<UserProvisionData>) =>
    apiClient.patch<User>(`/users/${id}`, {
      ...(data.facilityId !== undefined ? { facility_id: data.facilityId } : {}),
    }),

  toggleUserStatus: (id: string, isActive: boolean) =>
    apiClient.patch<User>(`/users/${id}/status`, { is_active: isActive }),

  deactivateUser: (id: string) => apiClient.patch<User>(`/users/${id}/status`, { is_active: false }),

  reactivateUser: (id: string) => apiClient.patch<User>(`/users/${id}/status`, { is_active: true }),

  listFacilities: () => apiClient.get<Facility[]>('/facilities'),

  getFacility: (id: string) => apiClient.get<Facility>(`/facilities/${id}`),

  getMe: () => apiClient.get<User>('/users/me'),
};