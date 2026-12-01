import Cookies from 'js-cookie';
import type { LoginRequest, LoginResponse, RefreshRequest, RefreshResponse, LogoutRequest } from '@/types/auth.types';

const ACCESS_TOKEN_KEY = 'rv_access_token';
const REFRESH_TOKEN_KEY = 'rv_refresh_token';
const USER_KEY = 'rv_user';

const API_BASE = process.env['NEXT_PUBLIC_API_URL'] ?? '/api/v1';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface TokenResponse {
  accessToken: string;
  refreshToken: string;
  user: User;
}

interface User {
  id: string;
  email: string;
  role: 'ADMIN' | 'DOCTOR';
  facilityId: string;
  name: string;
  bmdcRegNo?: string;
}

let refreshPromise: Promise<TokenResponse> | null = null;

function getAccessToken(): string | null {
  if (typeof window === 'undefined') return null;
  return Cookies.get(ACCESS_TOKEN_KEY) ?? null;
}

function getRefreshToken(): string | null {
  if (typeof window === 'undefined') return null;
  return Cookies.get(REFRESH_TOKEN_KEY) ?? null;
}

function setTokens(accessToken: string, refreshToken: string): void {
  Cookies.set(ACCESS_TOKEN_KEY, accessToken, { secure: true, sameSite: 'lax', path: '/' });
  Cookies.set(REFRESH_TOKEN_KEY, refreshToken, { secure: true, sameSite: 'lax', path: '/' });
}

function clearTokens(): void {
  Cookies.remove(ACCESS_TOKEN_KEY, { path: '/' });
  Cookies.remove(REFRESH_TOKEN_KEY, { path: '/' });
  Cookies.remove(USER_KEY, { path: '/' });
}

function getStoredUser(): User | null {
  if (typeof window === 'undefined') return null;
  const cookie = Cookies.get(USER_KEY);
  return cookie ? JSON.parse(cookie) : null;
}

function setStoredUser(user: User): void {
  Cookies.set(USER_KEY, JSON.stringify(user), { secure: true, sameSite: 'lax', path: '/' });
}

async function refreshAccessToken(): Promise<TokenResponse> {
  if (refreshPromise) return refreshPromise;

  const refreshToken = getRefreshToken();
  if (!refreshToken) throw new ApiError(401, 'NO_REFRESH_TOKEN', 'No refresh token available');

  refreshPromise = (async () => {
    const response = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });

    if (!response.ok) {
      clearTokens();
      throw new ApiError(response.status, 'REFRESH_FAILED', 'Token refresh failed');
    }

    const data = await response.json();
    setTokens(data.accessToken, data.refreshToken);
    setStoredUser(data.user);
    return data;
  })();

  try {
    return await refreshPromise;
  } finally {
    refreshPromise = null;
  }
}

async function request<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const accessToken = getAccessToken();

  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    ...options.headers,
  };

  let response = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (response.status === 401 && accessToken && !endpoint.includes('/auth/')) {
    try {
      await refreshAccessToken();
      const newAccessToken = getAccessToken();
      if (newAccessToken) {
        response = await fetch(`${API_BASE}${endpoint}`, {
          ...options,
          headers: { ...headers, Authorization: `Bearer ${newAccessToken}` },
          credentials: 'include',
        });
      }
    } catch {
      clearTokens();
      if (typeof window !== 'undefined') {
        window.location.href = '/login';
      }
      throw new ApiError(401, 'UNAUTHORIZED', 'Session expired. Please log in again.');
    }
  }

  if (!response.ok) {
    let errorData: { code?: string; message?: string; details?: unknown } = {};
    try {
      errorData = await response.json();
    } catch {
      // Ignore parse errors
    }
    throw new ApiError(
      response.status,
      errorData.code ?? 'API_ERROR',
      errorData.message ?? `Request failed with status ${response.status}`,
      errorData.details
    );
  }

  if (response.status === 204) return undefined as T;
  return response.json();
}

export const apiClient = {
  get: <T>(endpoint: string, options: { params?: Record<string, unknown>; headers?: Record<string, string> } = {}) => {
    const url = options.params
      ? `${endpoint}?${new URLSearchParams(
          Object.entries(options.params)
            .filter(([, value]) => value !== undefined && value !== null)
            .map(([key, value]) => [key, String(value)]),
        ).toString()}`
      : endpoint;
    return request<T>(url, { method: 'GET', headers: options.headers });
  },
  post: <T>(endpoint: string, body: unknown) =>
    request<T>(endpoint, { method: 'POST', body: JSON.stringify(body) }),
  patch: <T>(endpoint: string, body: unknown) =>
    request<T>(endpoint, { method: 'PATCH', body: JSON.stringify(body) }),
  delete: <T>(endpoint: string, options: { params?: Record<string, unknown>; headers?: Record<string, string> } = {}) =>
    request<T>(endpoint, { method: 'DELETE', headers: options.headers }),
};

export const authApi = {
  login: (email: string, password: string) =>
    apiClient.post<TokenResponse>('/auth/login', { email, password }),

  logout: () => {
    const refreshToken = getRefreshToken();
    return apiClient.post('/auth/logout', { refreshToken }).finally(clearTokens);
  },

  getCurrentUser: (): User | null => getStoredUser(),

  isAuthenticated: (): boolean => !!getAccessToken(),

  hasRole: (role: 'ADMIN' | 'DOCTOR'): boolean => {
    const user = getStoredUser();
    return user?.role === role;
  },
};

export { API_BASE, type User, type TokenResponse, getAccessToken, type LoginRequest, type LoginResponse, type RefreshRequest, type RefreshResponse, type LogoutRequest };