import { Router } from 'express';
import { checkAuth } from '../../middleware/checkAuth';
import { validateRequest } from '../../middleware/validateRequest';
import { auditLogger } from '../../middleware/auditLogger';
import * as smsController from './sms.controller';
import {
  deliveryCallbackValidation,
  dispatchSmsValidation,
  listSmsLogsValidation,
} from './sms.validation';

const router = Router();

router.post(
  '/sms/dispatch',
  checkAuth('ADMIN', 'DOCTOR', 'CAREGIVER'),
  validateRequest(dispatchSmsValidation),
  auditLogger('SMS_DISPATCH_REQUEST', 'sync_audit', 'sms_dispatch_logs'),
  smsController.dispatch,
);

router.get(
  '/sms/logs',
  checkAuth('ADMIN', 'DOCTOR', 'CAREGIVER'),
  validateRequest(listSmsLogsValidation),
  smsController.listLogs,
);

router.get('/sms/templates', checkAuth('ADMIN', 'DOCTOR'), smsController.listTemplates);

router.post(
  '/sms/gateway-callback',
  validateRequest(deliveryCallbackValidation),
  smsController.deliveryCallback,
);

export const smsRouter = router;
