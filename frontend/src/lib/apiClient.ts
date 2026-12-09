import Cookies from 'js-cookie';
import type { LoginRequest, LoginResponse, RefreshRequest, RefreshResponse, LogoutRequest, User } from '@/types/auth.types';

const ACCESS_TOKEN_KEY = 'rv_access_token';
const REFRESH_TOKEN_KEY = 'rv_refresh_token';
const USER_KEY = 'rv_user';

const API_BASE = process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:4000/api/v1';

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

interface ApiEnvelope<T> {
  success: boolean;
  statusCode: number;
  code?: string;
  message: string;
  data: T;
  meta?: unknown;
}

let refreshPromise: Promise<LoginResponse> | null = null;

const COOKIE_MAX_AGE = 86400;

function writeCookie(name: string, value: string, maxAge: number): void {
  if (typeof document === 'undefined') return;
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; SameSite=Lax; max-age=${maxAge}`;
}

function expireCookie(name: string): void {
  if (typeof document === 'undefined') return;
  document.cookie = `${name}=; path=/; SameSite=Lax; max-age=0`;
}

function getAccessToken(): string | null {
  if (typeof window === 'undefined') return null;
  return Cookies.get(ACCESS_TOKEN_KEY) ?? null;
}

function getRefreshToken(): string | null {
  if (typeof window === 'undefined') return null;
  return Cookies.get(REFRESH_TOKEN_KEY) ?? null;
}

function setTokens(accessToken: string, refreshToken: string): void {
  writeCookie(ACCESS_TOKEN_KEY, accessToken, COOKIE_MAX_AGE);
  writeCookie(REFRESH_TOKEN_KEY, refreshToken, COOKIE_MAX_AGE);
}

function clearTokens(): void {
  expireCookie(ACCESS_TOKEN_KEY);
  expireCookie(REFRESH_TOKEN_KEY);
  expireCookie(USER_KEY);
}

function getStoredUser(): User | null {
  if (typeof window === 'undefined') return null;
  const cookie = Cookies.get(USER_KEY);
  return cookie ? (JSON.parse(cookie) as User) : null;
}

function setStoredUser(user: User): void {
  writeCookie(USER_KEY, JSON.stringify(user), COOKIE_MAX_AGE);
}

async function refreshAccessToken(): Promise<LoginResponse> {
  if (refreshPromise) return refreshPromise;

  const refreshToken = getRefreshToken();
  if (!refreshToken) throw new ApiError(401, 'NO_REFRESH_TOKEN', 'No refresh token available');

  refreshPromise = (async () => {
    const response = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });

    if (!response.ok) {
      clearTokens();
      throw new ApiError(response.status, 'REFRESH_FAILED', 'Token refresh failed');
    }

    const envelope = (await response.json()) as ApiEnvelope<LoginResponse>;
    if (!envelope.success) {
      clearTokens();
      throw new ApiError(envelope.statusCode, envelope.code ?? 'REFRESH_FAILED', envelope.message);
    }

    const data = envelope.data;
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
    let errorData: { code?: string; message?: string; details?: unknown; meta?: { details?: unknown } } = {};
    try {
      errorData = (await response.json()) as {
        code?: string;
        message?: string;
        details?: unknown;
        meta?: { details?: unknown };
      };
    } catch {
      // Ignore parse errors
    }
    const details = errorData.meta?.details ?? errorData.details;
    throw new ApiError(
      response.status,
      errorData.code ?? 'API_ERROR',
      errorData.message ?? `Request failed with status ${response.status}`,
      details
    );
  }

  if (response.status === 204) return undefined as T;

  const envelope = (await response.json()) as ApiEnvelope<T>;
  if (!envelope.success) {
    throw new ApiError(
      envelope.statusCode,
      envelope.code ?? 'API_ERROR',
      envelope.message
    );
  }

  return envelope.data;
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
  login: async (identifier: string, password: string): Promise<LoginResponse> => {
    const data = await apiClient.post<LoginResponse>('/auth/login', { identifier, password });
    setTokens(data.accessToken, data.refreshToken);
    setStoredUser(data.user);
    return data;
  },

  logout: () => {
    const refreshToken = getRefreshToken();
    return apiClient.post('/auth/logout', { refresh_token: refreshToken }).finally(clearTokens);
  },

  getCurrentUser: (): User | null => getStoredUser(),

  isAuthenticated: (): boolean => !!getAccessToken(),

  hasRole: (role: 'ADMIN' | 'DOCTOR'): boolean => {
    const user = getStoredUser();
    return user?.role === role;
  },
};

export { API_BASE, type User, getAccessToken, type LoginRequest, type LoginResponse, type RefreshRequest, type RefreshResponse, type LogoutRequest };