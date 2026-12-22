import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const ACCESS_TOKEN_KEY = 'rv_access_token';
const EXPECTED_ISSUER = 'rural-vital-tele';
const EXPECTED_AUDIENCE = 'rvt-clients';

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function verifyAccessTokenEdge(
  token: string,
  secret: string,
): Promise<{ role: string } | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    if (!headerB64 || !payloadB64 || !sigB64) return null;

    const decoder = new TextDecoder();
    const header = JSON.parse(decoder.decode(base64UrlToBytes(headerB64))) as { alg?: unknown };
    if (header.alg !== 'HS256') return null;

    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const validSig = await crypto.subtle.verify(
      'HMAC',
      key,
      base64UrlToBytes(sigB64),
      encoder.encode(`${headerB64}.${payloadB64}`),
    );
    if (!validSig) return null;

    const payload = JSON.parse(decoder.decode(base64UrlToBytes(payloadB64))) as {
      exp?: unknown;
      iss?: unknown;
      aud?: unknown;
      role?: unknown;
    };
    if (typeof payload.exp !== 'number' || payload.exp * 1000 <= Date.now()) return null;
    if (payload.iss !== EXPECTED_ISSUER || payload.aud !== EXPECTED_AUDIENCE) return null;
    if (typeof payload.role !== 'string') return null;

    return { role: payload.role };
  } catch {
    return null;
  }
}

async function verifyTokenViaBackend(token: string): Promise<{ role: string } | null> {
  const backendOrigin = process.env['BACKEND_ORIGIN'] ?? 'http://localhost:4000';
  try {
    const res = await fetch(`${backendOrigin}/api/v1/auth/me`, {
      headers: { cookie: `${ACCESS_TOKEN_KEY}=${encodeURIComponent(token)}` },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const envelope = (await res.json()) as { success?: boolean; data?: { role?: unknown } };
    if (!envelope.success || typeof envelope.data?.role !== 'string') return null;
    return { role: envelope.data.role };
  } catch {
    return null;
  }
}

function redirectToLogin(request: NextRequest, pathname: string): NextResponse {
  const loginUrl = new URL('/login', request.url);
  loginUrl.searchParams.set('redirect', pathname);
  return NextResponse.redirect(loginUrl);
}

export async function middleware(request: NextRequest) {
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

  const token = request.cookies.get(ACCESS_TOKEN_KEY)?.value;
  if (!token) {
    return redirectToLogin(request, pathname);
  }

  const jwtSecret = process.env['JWT_ACCESS_SECRET'];
  const verified = jwtSecret
    ? await verifyAccessTokenEdge(token, jwtSecret)
    : await verifyTokenViaBackend(token);

  if (!verified) {
    return redirectToLogin(request, pathname);
  }

  if (isAdminRoute && verified.role !== 'ADMIN') {
    return NextResponse.redirect(new URL('/unauthorized', request.url));
  }

  if (isDoctorRoute && verified.role !== 'DOCTOR') {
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
