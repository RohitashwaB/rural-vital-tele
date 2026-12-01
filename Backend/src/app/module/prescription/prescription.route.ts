import { Router } from 'express';
import { checkAuth } from '../../middleware/checkAuth';
import { validateRequest } from '../../middleware/validateRequest';
import { auditLogger } from '../../middleware/auditLogger';
import * as prescriptionController from './prescription.controller';
import {
  createPrescriptionValidation,
  formularyValidation,
  listPrescriptionsValidation,
  prescriptionIdValidation,
} from './prescription.validation';

const router = Router();

router.get(
  '/formulary',
  checkAuth('ADMIN', 'DOCTOR', 'CAREGIVER', 'PATIENT'),
  validateRequest(formularyValidation),
  prescriptionController.listFormulary,
);

router.post(
  '/prescriptions',
  checkAuth('DOCTOR', 'ADMIN'),
  validateRequest(createPrescriptionValidation),
  auditLogger('PRESCRIPTION_CREATE', 'rx_ops', 'prescriptions'),
  prescriptionController.createPrescription,
);

router.get(
  '/prescriptions',
  checkAuth('ADMIN', 'DOCTOR', 'CAREGIVER', 'PATIENT'),
  validateRequest(listPrescriptionsValidation),
  prescriptionController.listPrescriptions,
);

router.get(
  '/prescriptions/:id',
  checkAuth('ADMIN', 'DOCTOR', 'CAREGIVER', 'PATIENT'),
  validateRequest(prescriptionIdValidation),
  auditLogger('PRESCRIPTION_READ', 'rx_ops', 'prescriptions'),
  prescriptionController.getPrescription,
);

export const prescriptionRouter = router;
