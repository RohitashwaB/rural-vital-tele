import { authApi, type User } from './apiClient';

export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const base64Url = token.split('.')[1];
    if (!base64Url) return null;
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(jsonPayload) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function getTokenExpiry(token: string): number | null {
  const payload = decodeJwtPayload(token);
  if (!payload || typeof payload['exp'] !== 'number') return null;
  return payload['exp'] * 1000;
}

export function isTokenExpired(token: string, bufferMs: number = 60000): boolean {
  const expiry = getTokenExpiry(token);
  if (!expiry) return true;
  return Date.now() + bufferMs >= expiry;
}

export function getRoleFromToken(token: string): 'ADMIN' | 'DOCTOR' | null {
  const payload = decodeJwtPayload(token);
  const role = payload?.[
    'role'
  ] as 'ADMIN' | 'DOCTOR' | undefined;
  return role ?? null;
}

export function getFacilityIdFromToken(token: string): string | null {
  const payload = decodeJwtPayload(token);
  return (payload?.[
    'facilityId'
  ] as string) ?? null;
}

export function getUserIdFromToken(token: string): string | null {
  const payload = decodeJwtPayload(token);
  return (payload?.[
    'sub'
  ] as string) ?? (payload?.[
    'userId'
  ] as string) ?? null;
}

export const ROLE_ROUTES = {
  ADMIN: '/admin',
  DOCTOR: '/doctor',
} as const;

export function getDefaultRouteForRole(role: 'ADMIN' | 'DOCTOR'): string {
  return ROLE_ROUTES[role];
}

export function getRouteForRole(role: 'ADMIN' | 'DOCTOR', pathname: string): string {
  const defaultRoute = getDefaultRouteForRole(role);
  if (pathname === '/login' || pathname === '/') return defaultRoute;
  if (pathname.startsWith('/admin') && role === 'ADMIN') return pathname;
  if (pathname.startsWith('/doctor') && role === 'DOCTOR') return pathname;
  return defaultRoute;
}

export function canAccessRoute(role: 'ADMIN' | 'DOCTOR', pathname: string): boolean {
  if (pathname.startsWith('/admin')) return role === 'ADMIN';
  if (pathname.startsWith('/doctor')) return role === 'DOCTOR';
  return true;
}

export function getRedirectPath(role: 'ADMIN' | 'DOCTOR' | null, pathname: string): string {
  if (!role) return '/login';
  if (!canAccessRoute(role, pathname)) {
    return getDefaultRouteForRole(role);
  }
  return pathname;
}

export function requireAuth(): Promise<User> {
  const user = authApi.getCurrentUser();
  if (!user) {
    throw new Error('Authentication required');
  }
  return Promise.resolve(user);
}

export async function requireRole(allowedRoles: ('ADMIN' | 'DOCTOR')[]): Promise<User> {
  const user = await requireAuth();
  const userRole = user.role as 'ADMIN' | 'DOCTOR' | 'CAREGIVER' | 'PATIENT';
  if (!allowedRoles.includes(userRole as 'ADMIN' | 'DOCTOR')) {
    throw new Error(`Access denied. Required role: ${allowedRoles.join(' or ')}`);
  }
  return user;
}

export function formatRoleDisplay(role: 'ADMIN' | 'DOCTOR'): string {
  switch (role) {
    case 'ADMIN': return 'System Administrator';
    case 'DOCTOR': return 'Referral Physician';
  }
}