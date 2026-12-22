import type { LoginRequest, LoginResponse, RefreshRequest, RefreshResponse, LogoutRequest, User } from '@/types/auth.types';
import type { PaginatedResponse } from '@/types';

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

interface ApiEnvelope<T> {
  success: boolean;
  statusCode: number;
  code?: string;
  message: string;
  data: T;
  meta?: unknown;
}

let refreshPromise: Promise<LoginResponse> | null = null;
let cachedUser: User | null = null;

function getAccessToken(): string | null {
  return null;
}

function clearClientSession(): void {
  cachedUser = null;
}

function getStoredUser(): User | null {
  return cachedUser;
}

function setStoredUser(user: User): void {
  cachedUser = user;
}

async function refreshAccessToken(): Promise<LoginResponse> {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    const response = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({}),
    });

    if (!response.ok) {
      clearClientSession();
      throw new ApiError(response.status, 'REFRESH_FAILED', 'Token refresh failed');
    }

    const envelope = (await response.json()) as ApiEnvelope<LoginResponse>;
    if (!envelope.success) {
      clearClientSession();
      throw new ApiError(envelope.statusCode, envelope.code ?? 'REFRESH_FAILED', envelope.message);
    }

    const data = envelope.data;
    setStoredUser(data.user);
    return data;
  })();

  try {
    return await refreshPromise;
  } finally {
    refreshPromise = null;
  }
}

async function requestEnvelope<T>(
  endpoint: string,
  options: RequestInit = {},
  hasRetried: boolean = false
): Promise<ApiEnvelope<T>> {
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...options.headers,
  };

  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (response.status === 401 && !hasRetried && !endpoint.includes('/auth/')) {
    try {
      await refreshAccessToken();
      return await requestEnvelope<T>(endpoint, options, true);
    } catch {
      clearClientSession();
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

  if (response.status === 204) {
    return { success: true, statusCode: 204, message: '', data: undefined as T };
  }

  const envelope = (await response.json()) as ApiEnvelope<T>;
  if (!envelope.success) {
    throw new ApiError(
      envelope.statusCode,
      envelope.code ?? 'API_ERROR',
      envelope.message
    );
  }

  return envelope;
}

async function request<T>(
  endpoint: string,
  options: RequestInit = {},
  hasRetried: boolean = false
): Promise<T> {
  const envelope = await requestEnvelope<T>(endpoint, options, hasRetried);
  return envelope.data;
}

function buildQueryUrl(endpoint: string, params?: Record<string, unknown>): string {
  if (!params) return endpoint;
  const search = new URLSearchParams(
    Object.entries(params)
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([key, value]) => [key, String(value)]),
  ).toString();
  return search ? `${endpoint}?${search}` : endpoint;
}

export const apiClient = {
  get: <T>(endpoint: string, options: { params?: Record<string, unknown>; headers?: Record<string, string> } = {}) =>
    request<T>(buildQueryUrl(endpoint, options.params), { method: 'GET', headers: options.headers }),
  getPaginated: async <T>(
    endpoint: string,
    options: { params?: Record<string, unknown>; headers?: Record<string, string> } = {},
  ): Promise<PaginatedResponse<T>> => {
    const envelope = await requestEnvelope<T[] | PaginatedResponse<T>>(
      buildQueryUrl(endpoint, options.params),
      { method: 'GET', headers: options.headers },
    );
    if (Array.isArray(envelope.data)) {
      const meta = (envelope.meta as PaginatedResponse<T>['meta'] | null | undefined) ?? {
        total: envelope.data.length,
        page: 1,
        limit: envelope.data.length,
      };
      return { data: envelope.data, meta };
    }
    if (envelope.data && typeof envelope.data === 'object' && Array.isArray(envelope.data.data)) {
      return envelope.data;
    }
    return { data: [], meta: { total: 0, page: 1, limit: 0 } };
  },
  post: <T>(endpoint: string, body: unknown) =>
    request<T>(endpoint, { method: 'POST', body: JSON.stringify(body) }),
  patch: <T>(endpoint: string, body: unknown) =>
    request<T>(endpoint, { method: 'PATCH', body: JSON.stringify(body) }),
  delete: <T>(endpoint: string, options: { params?: Record<string, unknown>; headers?: Record<string, string> } = {}) =>
    request<T>(buildQueryUrl(endpoint, options.params), { method: 'DELETE', headers: options.headers }),
};

export const authApi = {
  login: async (identifier: string, password: string): Promise<LoginResponse> => {
    const data = await apiClient.post<LoginResponse>('/auth/login', { identifier, password });
    setStoredUser(data.user);
    return data;
  },

  logout: () => {
    return apiClient.post('/auth/logout', {}).finally(clearClientSession);
  },

  fetchCurrentUser: async (): Promise<User | null> => {
    try {
      const user = await apiClient.get<User>('/auth/me');
      setStoredUser(user);
      return user;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        clearClientSession();
        return null;
      }
      throw e;
    }
  },

  getCurrentUser: (): User | null => getStoredUser(),

  isAuthenticated: (): boolean => !!cachedUser,

  hasRole: (role: 'ADMIN' | 'DOCTOR'): boolean => {
    const user = getStoredUser();
    return user?.role === role;
  },
};

export { API_BASE, type User, getAccessToken, type LoginRequest, type LoginResponse, type RefreshRequest, type RefreshResponse, type LogoutRequest };
