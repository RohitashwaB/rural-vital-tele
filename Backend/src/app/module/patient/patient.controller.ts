import type { Request, Response } from 'express';
import { requireUser } from '../../middleware/checkAuth';
import { catchAsync } from '../../utils/catchAsync';
import { sendResponse } from '../../utils/sendResponse';
import * as patientService from './patient.service';
import type { ListPatientsQueryInput } from './patient.validation';

export const createPatient = catchAsync(async (req: Request, res: Response) => {
  const actor = requireUser(req);
  const patient = await patientService.createPatient(req.body, actor);
  sendResponse(res, { statusCode: 201, message: 'Patient registered', data: patient });
});

export const getPatient = catchAsync(async (req: Request, res: Response) => {
  const actor = requireUser(req);
  const patient = await patientService.getPatientById(req.params.id as string, actor);
  sendResponse(res, { statusCode: 200, message: 'Patient retrieved', data: patient });
});

export const listPatients = catchAsync(async (req: Request, res: Response) => {
  const actor = requireUser(req);
  const query = req.query as unknown as ListPatientsQueryInput;
  const result = await patientService.listPatients(query, actor);
  sendResponse(res, {
    statusCode: 200,
    message: 'Patients retrieved',
    data: result.patients,
    meta: { total: result.total, page: result.page, limit: result.limit },
  });
});

export const updateSmsPreferences = catchAsync(async (req: Request, res: Response) => {
  const actor = requireUser(req);
  const patient = await patientService.updateSmsPreferences(req.params.id as string, req.body, actor);
  sendResponse(res, { statusCode: 200, message: 'SMS preferences updated', data: patient });
});

export const updatePatient = catchAsync(async (req: Request, res: Response) => {
  const actor = requireUser(req);
  const patient = await patientService.updatePatient(req.params.id as string, req.body, actor);
  sendResponse(res, { statusCode: 200, message: 'Patient updated', data: patient });
});
