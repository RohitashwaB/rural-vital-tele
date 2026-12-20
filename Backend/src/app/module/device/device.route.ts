import { Router } from 'express';
import { checkAuth } from '../../middleware/checkAuth';
import { validateRequest } from '../../middleware/validateRequest';
import * as deviceController from './device.controller';
import {
  enrollDeviceValidation,
  listDevicesValidation,
  revokeDeviceValidation,
  verifyPayloadValidation,
} from './device.validation';

const router = Router();

router.get('/devices', checkAuth('ADMIN'), validateRequest(listDevicesValidation), deviceController.listDevices);

router.post(
  '/verify',
  checkAuth('ADMIN', 'DOCTOR', 'CAREGIVER'),
  validateRequest(verifyPayloadValidation),
  deviceController.verifyPayload,
);

router.post(
  '/devices',
  checkAuth('ADMIN', 'DOCTOR', 'CAREGIVER'),
  validateRequest(enrollDeviceValidation),
  deviceController.enrollDevice,
);

router.post(
  '/devices/:id/revoke',
  checkAuth('ADMIN'),
  validateRequest(revokeDeviceValidation),
  deviceController.revokeDevice,
);

export const deviceRouter = router;
