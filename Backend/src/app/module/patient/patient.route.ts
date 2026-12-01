import { Router } from 'express';
import { checkAuth } from '../../middleware/checkAuth';
import { validateRequest } from '../../middleware/validateRequest';
import { auditLogger } from '../../middleware/auditLogger';
import * as patientController from './patient.controller';
import {
  createPatientValidation,
  listPatientsValidation,
  patientIdValidation,
  smsPrefsValidation,
} from './patient.validation';

const router = Router();

router.post(
  '/patients',
  checkAuth('ADMIN', 'DOCTOR', 'CAREGIVER'),
  validateRequest(createPatientValidation),
  patientController.createPatient,
);

router.get(
  '/patients',
  checkAuth('ADMIN', 'DOCTOR', 'CAREGIVER', 'PATIENT'),
  validateRequest(listPatientsValidation),
  auditLogger('PATIENT_LOOKUP', 'clinical_core', 'patients'),
  patientController.listPatients,
);

router.get(
  '/patients/:id',
  checkAuth('ADMIN', 'DOCTOR', 'CAREGIVER', 'PATIENT'),
  validateRequest(patientIdValidation),
  auditLogger('PATIENT_READ', 'clinical_core', 'patients'),
  patientController.getPatient,
);

router.patch(
  '/patients/:id/sms-prefs',
  checkAuth('ADMIN', 'DOCTOR', 'CAREGIVER'),
  validateRequest(smsPrefsValidation),
  auditLogger('PATIENT_SMS_PREFS_UPDATE', 'clinical_core', 'patients'),
  patientController.updateSmsPreferences,
);

export const patientRouter = router;
