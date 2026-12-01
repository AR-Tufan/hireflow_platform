import { Router } from 'express';
import { body } from 'express-validator';
import {
  sendContactMessage,
  listContactMessages,
  updateContactMessage,
} from '../controllers/contact.controller.js';
import { protect, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { emailRule, objectIdParam } from '../validators/common.js';

const router = Router();

router.post(
  '/',
  [
    body('name').trim().notEmpty().withMessage('Your name is required'),
    emailRule(),
    body('message').trim().notEmpty().withMessage('Message is required'),
  ],
  validate,
  sendContactMessage
);

router.use(protect, authorize('admin'));
router.get('/', listContactMessages);
router.patch('/:id', objectIdParam(), validate, updateContactMessage);

export default router;
