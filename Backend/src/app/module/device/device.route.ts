import { Router } from 'express';
import { checkAuth } from '../../middleware/checkAuth';
import { validateRequest } from '../../middleware/validateRequest';
import * as deviceController from './device.controller';
import {
  enrollDeviceValidation,
  listDevicesValidation,
  revokeDeviceValidation,
} from './device.validation';

const router = Router();

router.get('/devices', checkAuth('ADMIN'), validateRequest(listDevicesValidation), deviceController.listDevices);

router.post(
  '/devices',
  checkAuth('ADMIN'),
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
