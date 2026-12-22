import { Router } from 'express';
import { checkAuth } from '../../middleware/checkAuth';
import { createLoginRateLimiter } from '../../middleware/rateLimit';
import { validateRequest } from '../../middleware/validateRequest';
import * as authController from './auth.controller';
import { loginValidation, logoutValidation, refreshValidation } from './auth.validation';

const router = Router();
const loginRateLimiter = createLoginRateLimiter();

router.post('/auth/login', loginRateLimiter, validateRequest(loginValidation), authController.login);
router.post('/auth/refresh', validateRequest(refreshValidation), authController.refresh);
router.post('/auth/logout', validateRequest(logoutValidation), authController.logout);
router.get('/auth/me', checkAuth(), authController.me);

export const authRouter = router;
