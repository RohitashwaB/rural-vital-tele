import type { Request, Response } from 'express';
import { catchAsync } from '../../utils/catchAsync';
import { sendResponse } from '../../utils/sendResponse';
import * as authService from './auth.service';

export const login = catchAsync(async (req: Request, res: Response) => {
  const result = await authService.login(req.body);
  sendResponse(res, { statusCode: 200, message: 'Login successful', data: result });
});

export const refresh = catchAsync(async (req: Request, res: Response) => {
  const result = await authService.refreshSession(req.body);
  sendResponse(res, { statusCode: 200, message: 'Session refreshed', data: result });
});

export const logout = catchAsync(async (req: Request, res: Response) => {
  const result = await authService.logout(req.body.refresh_token);
  sendResponse(res, {
    statusCode: 200,
    message: result.revoked ? 'Logged out' : 'Session already inactive',
    data: result,
  });
});
