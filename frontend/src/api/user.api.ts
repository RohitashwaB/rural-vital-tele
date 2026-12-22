import { apiClient } from '@/lib/apiClient';
import type { User, UserProvisionData } from '@/types';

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

  updateUser: (id: string, data: Partial<UserProvisionData>) =>
    apiClient.patch<User>(`/users/${id}`, {
      ...(data.facilityId !== undefined ? { facility_id: data.facilityId } : {}),
    }),

  toggleUserStatus: (id: string, isActive: boolean) =>
    apiClient.patch<User>(`/users/${id}/status`, { is_active: isActive }),
};