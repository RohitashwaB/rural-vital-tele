import { apiClient, type LoginRequest, type LoginResponse, type RefreshRequest, type RefreshResponse, type LogoutRequest } from '@/lib/apiClient';

export const authApi = {
  login: (data: LoginRequest) => apiClient.post<LoginResponse>('/auth/login', data),

  refresh: (data: RefreshRequest) => apiClient.post<RefreshResponse>('/auth/refresh', data),

  logout: (data: LogoutRequest) => apiClient.post('/auth/logout', data),
};