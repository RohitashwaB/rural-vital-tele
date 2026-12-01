import { Router } from 'express';
import { checkAuth } from '../../middleware/checkAuth';
import { validateRequest } from '../../middleware/validateRequest';
import { auditLogger } from '../../middleware/auditLogger';
import * as rulesetController from './ruleset.controller';
import { publishRulesetValidation } from './ruleset.validation';

const router = Router();

router.get('/triage/ruleset', checkAuth(), rulesetController.getActiveRuleset);
router.get('/triage/rulesets', checkAuth('ADMIN'), rulesetController.listRulesets);

router.post(
  '/triage/ruleset',
  checkAuth('ADMIN'),
  validateRequest(publishRulesetValidation),
  auditLogger('RULESET_PUBLISH', 'auth_sec', 'triage_rulesets'),
  rulesetController.publishRuleset,
);

export const rulesetRouter = router;
