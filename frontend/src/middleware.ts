import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const ACCESS_TOKEN_KEY = 'rv_access_token';
const USER_KEY = 'rv_user';

function parseUser(cookie: string | undefined): { role: 'ADMIN' | 'DOCTOR' } | null {
  if (!cookie) return null;
  try {
    const user = JSON.parse(decodeURIComponent(cookie)) as { role?: unknown };
    if (user && (user.role === 'ADMIN' || user.role === 'DOCTOR')) {
      return { role: user.role };
    }
    return null;
  } catch {
    return null;
  }
}

function hasAccessToken(request: NextRequest): boolean {
  return request.cookies.has(ACCESS_TOKEN_KEY);
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const isAdminRoute = pathname.startsWith('/admin');
  const isDoctorRoute = pathname.startsWith('/doctor');
  const isPublicRoute =
    pathname.startsWith('/login') ||
    pathname.startsWith('/forgot-password') ||
    pathname.startsWith('/unauthorized') ||
    pathname.startsWith('/_next') ||
    pathname.startsWith('/api') ||
    pathname === '/' ||
    pathname.startsWith('/icons') ||
    pathname.startsWith('/manifest');

  if (isPublicRoute) {
    return NextResponse.next();
  }

  const user = parseUser(request.cookies.get(USER_KEY)?.value);
  const hasToken = hasAccessToken(request);

  if (!hasToken || !user) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('redirect', pathname);
    return NextResponse.redirect(loginUrl);
  }

  if (isAdminRoute && user.role !== 'ADMIN') {
    return NextResponse.redirect(new URL('/unauthorized', request.url));
  }

  if (isDoctorRoute && user.role !== 'DOCTOR') {
    return NextResponse.redirect(new URL('/unauthorized', request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/admin/:path*',
    '/doctor/:path*',
    '/login',
    '/forgot-password',
    '/unauthorized',
  ],
};