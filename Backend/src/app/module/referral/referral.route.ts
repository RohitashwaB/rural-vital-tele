import { Router } from 'express';
import { checkAuth } from '../../middleware/checkAuth';
import { validateRequest } from '../../middleware/validateRequest';
import { auditLogger } from '../../middleware/auditLogger';
import * as referralController from './referral.controller';
import {
  createReferralValidation,
  listReferralsValidation,
  referralCountValidation,
  referralIdValidation,
  updateReferralValidation,
} from './referral.validation';

const router = Router();

router.post(
  '/referrals',
  checkAuth('ADMIN', 'DOCTOR', 'CAREGIVER'),
  validateRequest(createReferralValidation),
  auditLogger('REFERRAL_CREATE', 'clinical_core', 'referrals'),
  referralController.createReferral,
);

router.get(
  '/referrals',
  checkAuth('ADMIN', 'DOCTOR', 'CAREGIVER'),
  validateRequest(listReferralsValidation),
  referralController.listReferrals,
);

router.get(
  '/referrals/count',
  checkAuth('ADMIN', 'DOCTOR', 'CAREGIVER'),
  validateRequest(referralCountValidation),
  referralController.countReferrals,
);

router.get(
  '/referrals/:id',
  checkAuth('ADMIN', 'DOCTOR', 'CAREGIVER'),
  validateRequest(referralIdValidation),
  auditLogger('REFERRAL_READ', 'clinical_core', 'referrals'),
  referralController.getReferral,
);

router.patch(
  '/referrals/:id',
  checkAuth('ADMIN', 'DOCTOR', 'CAREGIVER'),
  validateRequest(updateReferralValidation),
  auditLogger('REFERRAL_UPDATE', 'clinical_core', 'referrals'),
  referralController.updateReferral,
);

export const referralRouter = router;
