import crypto from 'node:crypto';
import jwt, { TokenExpiredError, type SignOptions } from 'jsonwebtoken';
import { config } from '../config';
import { AppError } from './AppError';

export type RoleName = 'ADMIN' | 'DOCTOR' | 'CAREGIVER' | 'PATIENT';

export interface AuthUser {
  userId: string;
  role: RoleName;
  facilityId: string | null;
  username: string;
  fullName: string;
}

export interface AccessTokenClaims extends AuthUser {
  sub: string;
  iat?: number;
  exp?: number;
  iss?: string;
  aud?: string;
  jti?: string;
}

export interface RefreshTokenMaterial {
  token: string;
  tokenHash: string;
  expiresAt: Date;
}

export function hashToken(token: string): string {
  // Keyed hash so the refresh-token secret is part of the storage trust boundary.
  return crypto.createHmac('sha256', config.jwt.refreshSecret).update(token).digest('hex');
}

export function signAccessToken(user: AuthUser): string {
  const options: SignOptions = {
    algorithm: 'HS256',
    expiresIn: config.jwt.accessTtl as SignOptions['expiresIn'],
    issuer: config.jwt.issuer,
    audience: config.jwt.audience,
    jwtid: crypto.randomUUID(),
  };

  return jwt.sign(
    {
      sub: user.userId,
      userId: user.userId,
      role: user.role,
      facilityId: user.facilityId,
      username: user.username,
      fullName: user.fullName,
    },
    config.jwt.accessSecret,
    options,
  );
}

/**
 * Verifies an access token. When `graceSeconds > 0` an expired token whose
 * signature is still valid is accepted within the offline grace window, which
 * allows CHWs who synced while offline to push encounters without re-login.
 */
export function verifyAccessToken(
  token: string,
  options: { graceSeconds?: number } = {},
): AccessTokenClaims {
  if (!token) throw new AppError(401, 'Missing access token');

  const verifyOptions: jwt.VerifyOptions = {
    algorithms: ['HS256'],
    issuer: config.jwt.issuer,
    audience: config.jwt.audience,
  };

  try {
    return jwt.verify(token, config.jwt.accessSecret, verifyOptions) as unknown as AccessTokenClaims;
  } catch (error) {
    const graceSeconds = options.graceSeconds ?? 0;
    if (error instanceof TokenExpiredError && graceSeconds > 0) {
      try {
        const decoded = jwt.verify(token, config.jwt.accessSecret, {
          ...verifyOptions,
          ignoreExpiration: true,
        }) as unknown as AccessTokenClaims;

        const expiresAt = (decoded.exp ?? 0) * 1000;
        if (expiresAt + graceSeconds * 1000 >= Date.now()) {
          return decoded;
        }
      } catch {
        // fall through to the generic error below
      }
    }
    throw new AppError(401, 'Invalid or expired access token');
  }
}

export function createRefreshToken(): RefreshTokenMaterial {
  const token = crypto.randomBytes(48).toString('base64url');
  const expiresAt = new Date(
    Date.now() + config.jwt.refreshTtlDays * 24 * 60 * 60 * 1000,
  );
  return { token, tokenHash: hashToken(token), expiresAt };
}

export function accessTokenTtlSeconds(): number {
  const match = /^(\d+)([smhd])$/.exec(config.jwt.accessTtl.trim());
  if (!match) return 900;
  const value = Number(match[1]);
  const unit = match[2];
  const multipliers: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };
  return value * (multipliers[unit] ?? 60);
}
