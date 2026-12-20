import type { Request, Response } from 'express';
import { requireUser } from '../../middleware/checkAuth';
import { catchAsync } from '../../utils/catchAsync';
import { sendResponse } from '../../utils/sendResponse';
import * as referralService from './referral.service';
import type { ReferralQueryInput } from './referral.validation';

export const createReferral = catchAsync(async (req: Request, res: Response) => {
  const actor = requireUser(req);
  const referral = await referralService.createReferral(req.body, actor);
  sendResponse(res, { statusCode: 201, message: 'Referral created', data: referral });
});

export const listReferrals = catchAsync(async (req: Request, res: Response) => {
  const actor = requireUser(req);
  const query = req.query as unknown as ReferralQueryInput;
  const result = await referralService.listReferrals(query, actor);
  sendResponse(res, {
    statusCode: 200,
    message: 'Referrals retrieved',
    data: result.referrals,
    meta: { total: result.total, page: result.page, limit: result.limit },
  });
});

export const getReferral = catchAsync(async (req: Request, res: Response) => {
  const actor = requireUser(req);
  const referral = await referralService.getReferralById(req.params.id as string, actor);
  sendResponse(res, { statusCode: 200, message: 'Referral retrieved', data: referral });
});

export const updateReferral = catchAsync(async (req: Request, res: Response) => {
  const actor = requireUser(req);
  const referral = await referralService.updateReferral(req.params.id as string, req.body, actor);
  sendResponse(res, { statusCode: 200, message: 'Referral updated', data: referral });
});

export const countReferrals = catchAsync(async (req: Request, res: Response) => {
  const actor = requireUser(req);
  const query = req.query as unknown as { assigned_doctor_id?: string };
  const doctorId = query.assigned_doctor_id ?? actor.userId;
  const count = await referralService.countReferrals(doctorId, actor);
  sendResponse(res, { statusCode: 200, message: 'Referral count retrieved', data: { count } });
});
