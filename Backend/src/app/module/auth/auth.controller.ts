import type { Request, Response } from 'express';
import { requireUser } from '../../middleware/checkAuth';
import { AppError } from '../../utils/AppError';
import { catchAsync } from '../../utils/catchAsync';
import {
  REFRESH_COOKIE_NAME,
  clearAuthCookies,
  parseCookieHeader,
  setAuthCookies,
} from '../../utils/cookies';
import { sendResponse } from '../../utils/sendResponse';
import * as authService from './auth.service';

function withWireAliases<T extends { accessToken: string; refreshToken: string; user: { role: string } }>(
  result: T,
): T & { access_token: string; refresh_token: string; role: string } {
  return {
    ...result,
    access_token: result.accessToken,
    refresh_token: result.refreshToken,
    role: result.user.role,
  };
}

export const login = catchAsync(async (req: Request, res: Response) => {
  const body = {
    ...req.body,
    identifier: req.body.identifier ?? req.body.username,
  };
  const result = await authService.login(body);
  setAuthCookies(
    res,
    result.accessToken,
    result.refreshToken,
    result.accessTokenExpiresIn,
    new Date(result.refreshTokenExpiresAt),
  );
  sendResponse(res, {
    statusCode: 200,
    message: 'Login successful',
    data: withWireAliases(result),
  });
});

export const refresh = catchAsync(async (req: Request, res: Response) => {
  const refreshToken =
    (req.body.refresh_token as string | undefined) ??
    parseCookieHeader(req.headers.cookie)[REFRESH_COOKIE_NAME];
  if (!refreshToken) {
    throw new AppError(401, 'Refresh token is required');
  }
  const result = await authService.refreshSession({
    ...req.body,
    refresh_token: refreshToken,
  });
  setAuthCookies(
    res,
    result.accessToken,
    result.refreshToken,
    result.accessTokenExpiresIn,
    new Date(result.refreshTokenExpiresAt),
  );
  sendResponse(res, {
    statusCode: 200,
    message: 'Session refreshed',
    data: withWireAliases(result),
  });
});

export const logout = catchAsync(async (req: Request, res: Response) => {
  const refreshToken =
    (req.body.refresh_token as string | undefined) ??
    parseCookieHeader(req.headers.cookie)[REFRESH_COOKIE_NAME];
  clearAuthCookies(res);
  const result = refreshToken
    ? await authService.logout(refreshToken)
    : { revoked: false };
  sendResponse(res, {
    statusCode: 200,
    message: result.revoked ? 'Logged out' : 'Session already inactive',
    data: result,
  });
});

export const me = catchAsync(async (req: Request, res: Response) => {
  const user = await authService.getCurrentUser(requireUser(req).userId);
  sendResponse(res, {
    statusCode: 200,
    message: 'Current user fetched',
    data: user,
  });
});
