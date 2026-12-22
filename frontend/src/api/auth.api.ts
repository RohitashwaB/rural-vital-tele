import { apiClient, type LoginRequest, type LoginResponse, type LogoutRequest } from '@/lib/apiClient';

export const authApi = {
  login: (data: LoginRequest) => apiClient.post<LoginResponse>('/auth/login', data),

  logout: (data: LogoutRequest) => apiClient.post('/auth/logout', data),
};