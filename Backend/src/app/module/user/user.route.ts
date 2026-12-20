import { Router } from 'express';
import { checkAuth } from '../../middleware/checkAuth';
import { validateRequest } from '../../middleware/validateRequest';
import * as userController from './user.controller';
import {
  createUserValidation,
  listUsersValidation,
  toggleUserStatusValidation,
  updateUserValidation,
} from './user.validation';

const router = Router();

router.get('/users/me', checkAuth(), userController.me);

router.post(
  '/users',
  checkAuth('ADMIN'),
  validateRequest(createUserValidation),
  userController.createUser,
);

router.get(
  '/users',
  checkAuth('ADMIN', 'DOCTOR'),
  validateRequest(listUsersValidation),
  userController.listUsers,
);

router.patch(
  '/users/:id/status',
  checkAuth('ADMIN'),
  validateRequest(toggleUserStatusValidation),
  userController.toggleUserStatus,
);

router.patch(
  '/users/:id',
  checkAuth('ADMIN'),
  validateRequest(updateUserValidation),
  userController.updateUser,
);

router.get('/facilities', checkAuth(), userController.listFacilities);

export const userRouter = router;
