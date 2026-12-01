import { Router } from 'express';
import { body } from 'express-validator';
import {
  applyToJob,
  getMyApplications,
  getApplication,
  updateApplicationStatus,
  withdrawApplication,
  shortlistApplicant,
  rejectApplicant,
} from '../controllers/application.controller.js';
import { protect, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { objectIdParam } from '../validators/common.js';
import { APPLICATION_STATUSES } from '../models/Application.js';

const router = Router();
router.use(protect);

router.post(
  '/',
  authorize('seeker'),
  [body('job').isMongoId().withMessage('Invalid job id')],
  validate,
  applyToJob
);
router.post('/apply/:jobId', authorize('seeker'), objectIdParam('jobId'), validate, applyToJob);
router.get('/me', authorize('seeker'), getMyApplications);
router.get('/:id', objectIdParam(), validate, getApplication);
router.patch(
  '/:id/status',
  objectIdParam(),
  [body('status').isIn(APPLICATION_STATUSES).withMessage('Invalid application status')],
  validate,
  updateApplicationStatus
);
router.patch('/:id/shortlist', objectIdParam(), validate, shortlistApplicant);
router.patch('/:id/reject', objectIdParam(), validate, rejectApplicant);
router.delete('/:id', authorize('seeker'), objectIdParam(), validate, withdrawApplication);

export default router;
