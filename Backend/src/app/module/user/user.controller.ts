import type { Request, Response } from 'express';
import { requireUser } from '../../middleware/checkAuth';
import { catchAsync } from '../../utils/catchAsync';
import { sendResponse } from '../../utils/sendResponse';
import * as userService from './user.service';
import type { ListUsersQueryInput } from './user.validation';

export const me = catchAsync(async (req: Request, res: Response) => {
  const user = requireUser(req);
  sendResponse(res, {
    statusCode: 200,
    message: 'Authenticated account',
    data: {
      userId: user.userId,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      facilityId: user.facilityId,
    },
  });
});

export const createUser = catchAsync(async (req: Request, res: Response) => {
  const user = await userService.createUser(req.body);
  sendResponse(res, { statusCode: 201, message: 'User account created', data: user });
});

export const listUsers = catchAsync(async (req: Request, res: Response) => {
  const query = req.query as unknown as ListUsersQueryInput;
  const result = await userService.listUsers(query);
  sendResponse(res, {
    statusCode: 200,
    message: 'Users retrieved',
    data: result.users,
    meta: { total: result.total, page: result.page, limit: result.limit },
  });
});

export const listFacilities = catchAsync(async (_req: Request, res: Response) => {
  const facilities = await userService.listFacilities();
  sendResponse(res, { statusCode: 200, message: 'Facilities retrieved', data: facilities });
});
