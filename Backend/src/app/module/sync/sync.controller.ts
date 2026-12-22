import type { Request, Response } from 'express';
import { requireUser } from '../../middleware/checkAuth';
import { catchAsync } from '../../utils/catchAsync';
import { sendResponse } from '../../utils/sendResponse';
import * as syncService from './sync.service';
import type { ListAuditLogsQueryInput, ListGatewayRejectionsQueryInput } from './sync.validation';

export const push = catchAsync(async (req: Request, res: Response) => {
  const actor = requireUser(req);
  const result = await syncService.pushEncounters(req.body, actor, req.ip);
  const statusCode = result.counts.retry > 0 ? 409 : 200;
  sendResponse(res, {
    statusCode,
    message:
      `Sync batch processed: ${result.counts.accepted} accepted, ${result.counts.duplicate} duplicate, ` +
      `${result.counts.retry} retry, ${result.counts.rejected} rejected`,
    data: result,
  });
});

export const createEncounter = catchAsync(async (req: Request, res: Response) => {
  const actor = requireUser(req);
  const result = await syncService.submitSingleEncounter(req.body, actor, req.ip);
  const statusCode = result.status === 'REJECTED' ? 422 : result.status === 'DUPLICATE' ? 200 : 201;
  sendResponse(res, {
    statusCode,
    message:
      result.status === 'ACCEPTED'
        ? 'Encounter accepted'
        : result.status === 'DUPLICATE'
          ? 'Encounter already exists'
          : `Encounter rejected: ${result.reason ?? 'unknown reason'}`,
    data: result,
  });
});

function optionalCursor(value: string | undefined): bigint | undefined {
  return value === undefined ? undefined : BigInt(value);
}

export const pull = catchAsync(async (req: Request, res: Response) => {
  const actor = requireUser(req);
  const query = req.query as unknown as {
    since: string;
    since_patients?: string;
    since_cards?: string;
    since_encounters?: string;
    since_referrals?: string;
    since_prescriptions?: string;
    limit: number;
    facility_id?: string;
  };

  const result = await syncService.pullDelta(
    {
      since: BigInt(query.since),
      sincePatients: optionalCursor(query.since_patients),
      sinceCards: optionalCursor(query.since_cards),
      sinceEncounters: optionalCursor(query.since_encounters),
      sinceReferrals: optionalCursor(query.since_referrals),
      sincePrescriptions: optionalCursor(query.since_prescriptions),
      limit: query.limit,
      facility_id: query.facility_id,
    },
    actor,
  );

  sendResponse(res, { statusCode: 200, message: 'Delta pull completed', data: result });
});

export const listAuditLogs = catchAsync(async (req: Request, res: Response) => {
  const query = req.query as unknown as ListAuditLogsQueryInput;
  const result = await syncService.listAuditLogs(query);
  sendResponse(res, {
    statusCode: 200,
    message: 'Audit logs retrieved',
    data: result.data,
    meta: result.meta,
  });
});

export const listGatewayRejections = catchAsync(async (req: Request, res: Response) => {
  const query = req.query as unknown as ListGatewayRejectionsQueryInput;
  const result = await syncService.listGatewayRejections(query);
  sendResponse(res, {
    statusCode: 200,
    message: 'Gateway rejections retrieved',
    data: result.data,
    meta: result.meta,
  });
});
