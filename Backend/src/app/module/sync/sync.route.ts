import { Router } from 'express';
import { checkAuth } from '../../middleware/checkAuth';
import { validateRequest } from '../../middleware/validateRequest';
import * as syncController from './sync.controller';
import {
  createEncounterValidation,
  listAuditLogsValidation,
  listGatewayRejectionsValidation,
  pullValidation,
  syncPushValidation,
} from './sync.validation';

const router = Router();

router.post(
  '/encounters',
  checkAuth('CAREGIVER', 'DOCTOR', 'ADMIN'),
  validateRequest(createEncounterValidation),
  syncController.createEncounter,
);

router.post(
  '/sync/push',
  checkAuth('CAREGIVER', 'DOCTOR', 'ADMIN'),
  validateRequest(syncPushValidation),
  syncController.push,
);

router.get(
  '/sync/pull',
  checkAuth('CAREGIVER', 'DOCTOR', 'ADMIN'),
  validateRequest(pullValidation),
  syncController.pull,
);

router.get(
  '/audit/logs',
  checkAuth('ADMIN'),
  validateRequest(listAuditLogsValidation),
  syncController.listAuditLogs,
);

router.get(
  '/audit/gateway-rejections',
  checkAuth('ADMIN'),
  validateRequest(listGatewayRejectionsValidation),
  syncController.listGatewayRejections,
);

export const syncRouter = router;
