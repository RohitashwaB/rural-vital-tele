import type { Request, Response } from 'express';
import { catchAsync } from '../../utils/catchAsync';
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
  sendResponse(res, {
    statusCode: 200,
    message: 'Login successful',
    data: withWireAliases(result),
  });
});

export const refresh = catchAsync(async (req: Request, res: Response) => {
  const result = await authService.refreshSession(req.body);
  sendResponse(res, {
    statusCode: 200,
    message: 'Session refreshed',
    data: withWireAliases(result),
  });
});

export const logout = catchAsync(async (req: Request, res: Response) => {
  const result = await authService.logout(req.body.refresh_token);
  sendResponse(res, {
    statusCode: 200,
    message: result.revoked ? 'Logged out' : 'Session already inactive',
    data: result,
  });
});
