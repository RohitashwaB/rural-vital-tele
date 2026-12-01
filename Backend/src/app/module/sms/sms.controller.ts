import type { Request, Response } from 'express';
import { requireUser } from '../../middleware/checkAuth';
import { catchAsync } from '../../utils/catchAsync';
import { sendResponse } from '../../utils/sendResponse';
import * as smsService from './sms.service';
import type { ListSmsLogsQueryInput } from './sms.validation';

export const dispatch = catchAsync(async (req: Request, res: Response) => {
  const actor = requireUser(req);
  const log = await smsService.dispatchSms(req.body, actor);
  sendResponse(res, {
    statusCode: 201,
    message:
      log.deliveryStatus === 'BLOCKED_NO_CONSENT'
        ? 'SMS dispatch blocked: patient consent is not on file'
        : 'SMS queued for dispatch',
    data: log,
  });
});

export const listLogs = catchAsync(async (req: Request, res: Response) => {
  const actor = requireUser(req);
  const query = req.query as unknown as ListSmsLogsQueryInput;
  const result = await smsService.listSmsLogs(query, actor);
  sendResponse(res, {
    statusCode: 200,
    message: 'SMS dispatch logs retrieved',
    data: result.logs,
    meta: { total: result.total, page: result.page, limit: result.limit },
  });
});

export const listTemplates = catchAsync(async (_req: Request, res: Response) => {
  const templates = await smsService.listTemplates();
  sendResponse(res, { statusCode: 200, message: 'SMS templates retrieved', data: templates });
});

export const deliveryCallback = catchAsync(async (req: Request, res: Response) => {
  smsService.verifyGatewayCallbackSecret(
    (req.headers['x-gateway-secret'] as string | undefined) ?? undefined,
  );
  const log = await smsService.handleDeliveryCallback(req.body);
  sendResponse(res, { statusCode: 200, message: 'Delivery status updated', data: log });
});
