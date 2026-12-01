import type { Request, Response } from 'express';
import { requireUser } from '../../middleware/checkAuth';
import { catchAsync } from '../../utils/catchAsync';
import { sendResponse } from '../../utils/sendResponse';
import * as prescriptionService from './prescription.service';
import type { ListPrescriptionsQueryInput } from './prescription.validation';

export const createPrescription = catchAsync(async (req: Request, res: Response) => {
  const actor = requireUser(req);
  const prescription = await prescriptionService.createPrescription(req.body, actor);
  sendResponse(res, { statusCode: 201, message: 'Prescription issued', data: prescription });
});

export const getPrescription = catchAsync(async (req: Request, res: Response) => {
  const actor = requireUser(req);
  const prescription = await prescriptionService.getPrescriptionById(req.params.id as string, actor);
  sendResponse(res, { statusCode: 200, message: 'Prescription retrieved', data: prescription });
});

export const listPrescriptions = catchAsync(async (req: Request, res: Response) => {
  const actor = requireUser(req);
  const query = req.query as unknown as ListPrescriptionsQueryInput;
  const result = await prescriptionService.listPrescriptions(query, actor);
  sendResponse(res, {
    statusCode: 200,
    message: 'Prescriptions retrieved',
    data: result.prescriptions,
    meta: { total: result.total, page: result.page, limit: result.limit },
  });
});

export const listFormulary = catchAsync(async (req: Request, res: Response) => {
  const drugs = await prescriptionService.listFormulary(
    req.query as { search?: string; essentialOnly?: boolean },
  );
  sendResponse(res, { statusCode: 200, message: 'Formulary retrieved', data: drugs });
});
