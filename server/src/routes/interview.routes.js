import { Router } from 'express';
import { body } from 'express-validator';
import {
  listInterviews,
  getInterview,
  scheduleInterview,
  updateInterview,
  deleteInterview,
} from '../controllers/interview.controller.js';
import { protect } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { objectIdParam } from '../validators/common.js';
import { INTERVIEW_PLATFORMS, INTERVIEW_STATUSES } from '../models/Interview.js';

const router = Router();
router.use(protect);

router.get('/', listInterviews);
router.post(
  '/',
  [
    body('application').isMongoId().withMessage('A valid application id is required'),
    body('dateTime').notEmpty().withMessage('Date and time is required').isISO8601().toDate(),
    body('platform').optional().isIn(INTERVIEW_PLATFORMS).withMessage('Invalid platform'),
    body('status').optional().isIn(INTERVIEW_STATUSES).withMessage('Invalid status'),
  ],
  validate,
  scheduleInterview
);
router.get('/:id', objectIdParam(), validate, getInterview);
router.put('/:id', objectIdParam(), validate, updateInterview);
router.delete('/:id', objectIdParam(), validate, deleteInterview);

export default router;
