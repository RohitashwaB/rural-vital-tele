import type { Request, Response } from 'express';
import { catchAsync } from '../../utils/catchAsync';
import { requireUser } from '../../middleware/checkAuth';
import { sendResponse } from '../../utils/sendResponse';
import * as rulesetService from './ruleset.service';

export const getActiveRuleset = catchAsync(async (_req: Request, res: Response) => {
  const ruleset = await rulesetService.getActiveRuleset();
  res.setHeader('Cache-Control', 'public, max-age=60');
  sendResponse(res, { statusCode: 200, message: 'Active ruleset retrieved', data: ruleset });
});

export const listRulesets = catchAsync(async (_req: Request, res: Response) => {
  const rulesets = await rulesetService.listRulesets();
  sendResponse(res, { statusCode: 200, message: 'Rulesets retrieved', data: rulesets });
});

export const publishRuleset = catchAsync(async (req: Request, res: Response) => {
  const admin = requireUser(req);
  const ruleset = await rulesetService.publishRuleset(req.body, admin.userId);
  sendResponse(res, { statusCode: 201, message: 'Ruleset published', data: ruleset });
});
