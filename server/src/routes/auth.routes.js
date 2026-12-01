import { Router } from 'express';
import { body } from 'express-validator';
import {
  register,
  registerSeeker,
  registerEmployer,
  login,
  logout,
  me,
  forgotPassword,
  resetPassword,
} from '../controllers/auth.controller.js';
import { protect } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { emailRule, passwordRule, confirmPasswordRule } from '../validators/common.js';

const router = Router();

const seekerRules = [
  body('name').trim().notEmpty().withMessage('Full name is required'),
  emailRule(),
  passwordRule(),
  confirmPasswordRule(),
];

const employerRules = [
  body('companyName').trim().notEmpty().withMessage('Company name is required'),
  emailRule(),
  passwordRule(),
  confirmPasswordRule(),
];

router.post('/register/seeker', seekerRules, validate, registerSeeker);
router.post('/register/employer', employerRules, validate, registerEmployer);
router.post(
  '/register',
  [
    body('name').trim().notEmpty().withMessage('Name or company name is required'),
    emailRule(),
    passwordRule(),
    body('role').optional().isIn(['seeker', 'employer']).withMessage('Invalid role'),
  ],
  validate,
  register
);
router.post('/login', [emailRule(), passwordRule()], validate, login);
router.post('/logout', logout);
router.get('/me', protect, me);
router.post('/forgot-password', [emailRule()], validate, forgotPassword);
router.post(
  '/reset-password',
  [
    body('token').notEmpty().withMessage('Reset token is required'),
    passwordRule('newPassword'),
    confirmPasswordRule('confirmPassword', 'newPassword'),
  ],
  validate,
  resetPassword
);

export default router;
