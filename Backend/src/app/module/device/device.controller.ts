import type { Request, Response } from 'express';
import { requireUser } from '../../middleware/checkAuth';
import { AppError } from '../../utils/AppError';
import { catchAsync } from '../../utils/catchAsync';
import { sendResponse } from '../../utils/sendResponse';
import * as deviceService from './device.service';

export const enrollDevice = catchAsync(async (req: Request, res: Response) => {
  const actor = requireUser(req);
  if (actor.role !== 'ADMIN') {
    if (!actor.facilityId || req.body.assigned_facility_id !== actor.facilityId) {
      throw new AppError(403, 'You may only enroll devices for your own facility');
    }
    if (actor.role === 'CAREGIVER' && req.body.assigned_chw_id && req.body.assigned_chw_id !== actor.userId) {
      throw new AppError(403, 'Caregivers may only enroll devices for their own account');
    }
  }
  const device = await deviceService.enrollDevice(req.body, actor);
  sendResponse(res, { statusCode: 201, message: 'Edge device enrolled', data: device });
});

export const revokeDevice = catchAsync(async (req: Request, res: Response) => {
  const device = await deviceService.revokeDevice(req.params.id as string, req.body.reason);
  sendResponse(res, { statusCode: 200, message: 'Edge device revoked', data: device });
});

export const verifyPayload = catchAsync(async (req: Request, res: Response) => {
  const result = await deviceService.verifyPayload(req.body);
  sendResponse(res, {
    statusCode: 200,
    message: result.valid ? 'Signature valid' : 'Signature invalid',
    data: result,
  });
});

export const listDevices = catchAsync(async (req: Request, res: Response) => {
  const devices = await deviceService.listDevices(
    req.query as { status?: 'ACTIVE' | 'SUSPENDED' | 'REVOKED'; facility_id?: string },
  );
  sendResponse(res, { statusCode: 200, message: 'Edge devices retrieved', data: devices });
});

export const jwks = catchAsync(async (_req: Request, res: Response) => {
  const jwks = await deviceService.getJwks();
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.status(200).json(jwks);
});
