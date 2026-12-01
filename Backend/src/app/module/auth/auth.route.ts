import { Router } from 'express';
import { validateRequest } from '../../middleware/validateRequest';
import * as authController from './auth.controller';
import { loginValidation, logoutValidation, refreshValidation } from './auth.validation';

const router = Router();

router.post('/auth/login', validateRequest(loginValidation), authController.login);
router.post('/auth/refresh', validateRequest(refreshValidation), authController.refresh);
router.post('/auth/logout', validateRequest(logoutValidation), authController.logout);

export const authRouter = router;
