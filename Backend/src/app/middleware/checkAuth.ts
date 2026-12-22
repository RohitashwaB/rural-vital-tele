import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { config } from '../config';
import { prisma } from '../lib/prisma';
import { AppError } from '../utils/AppError';
import { ACCESS_COOKIE_NAME, parseCookieHeader } from '../utils/cookies';
import { verifyAccessToken, type RoleName } from '../utils/jwt';

export interface AuthenticatedUser {
  userId: string;
  role: RoleName;
  facilityId: string | null;
  username: string;
  fullName: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

// The offline grace window is deliberately limited to CHW sync endpoints.
const OFFLINE_GRACE_PATHS = new Set([
  '/api/v1/encounters',
  '/api/v1/sync/push',
  '/api/v1/sync/pull',
]);

function isOfflineSyncRequest(req: Request): boolean {
  return OFFLINE_GRACE_PATHS.has(req.originalUrl.split('?')[0] ?? '');
}

/**
 * JWT verification, active-account enforcement and role-based access control.
 *
 * Expired but correctly signed tokens are accepted only for CAREGIVERs on the
 * offline sync endpoints. Every request re-checks the account so deactivated
 * users lose access immediately, including while using a still-valid token.
 */
export const checkAuth = (...allowedRoles: RoleName[]): RequestHandler => {
  return (req: Request, _res: Response, next: NextFunction) => {
    void (async () => {
      const header = req.headers.authorization;
      const bearerToken = header?.startsWith('Bearer ')
        ? header.slice('Bearer '.length).trim()
        : '';
      const cookieToken = parseCookieHeader(req.headers.cookie)[ACCESS_COOKIE_NAME] ?? '';
      const token = bearerToken || cookieToken;
      if (!token) {
        next(new AppError(401, 'Authentication token is required'));
        return;
      }

      let claims;
      try {
        claims = verifyAccessToken(token);
      } catch (strictError) {
        if (!isOfflineSyncRequest(req)) {
          next(strictError);
          return;
        }

        try {
          claims = verifyAccessToken(token, {
            graceSeconds: config.jwt.offlineGraceSeconds,
          });
        } catch {
          next(strictError);
          return;
        }

        if (claims.role !== 'CAREGIVER') {
          next(strictError);
          return;
        }
      }

      const user = await prisma.user.findUnique({
        where: { user_id: claims.sub },
        select: {
          user_id: true,
          username: true,
          full_name: true,
          role: true,
          facility_id: true,
          is_active: true,
        },
      });

      if (!user || !user.is_active) {
        next(new AppError(401, 'Account is inactive or no longer exists'));
        return;
      }

      req.user = {
        userId: user.user_id,
        role: user.role,
        facilityId: user.facility_id,
        username: user.username,
        fullName: user.full_name,
      };

      if (allowedRoles.length > 0 && !allowedRoles.includes(user.role)) {
        next(new AppError(403, `Role ${user.role} is not permitted to access this resource`));
        return;
      }

      next();
    })().catch(next);
  };
};

export function requireUser(req: Request): AuthenticatedUser {
  if (!req.user) throw new AppError(401, 'Authentication required');
  return req.user;
}
