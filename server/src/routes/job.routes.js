import { Router } from 'express';
import { body } from 'express-validator';
import {
  listJobs,
  getJob,
  createJob,
  updateJob,
  deleteJob,
  setJobStatus,
  flagJob,
  getJobApplicants,
  getJobRanking,
} from '../controllers/job.controller.js';
import { protect, authorize, optionalProtect } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { objectIdParam, parseSkills } from '../validators/common.js';
import { JOB_CATEGORIES, JOB_TYPES, JOB_STATUSES } from '../models/Job.js';

const router = Router();

router.get('/', optionalProtect, listJobs);
router.get('/:id', optionalProtect, getJob);

router.use(protect);

router.post(
  '/',
  [
    body('title').trim().notEmpty().withMessage('Job title is required'),
    body('category').optional().isIn(JOB_CATEGORIES).withMessage('Invalid category'),
    body('jobType').optional().isIn(JOB_TYPES).withMessage('Invalid job type'),
    body('status').optional().isIn(JOB_STATUSES).withMessage('Invalid job status'),
    parseSkills,
  ],
  validate,
  createJob
);
router.put(
  '/:id',
  [
    objectIdParam(),
    body('title').trim().notEmpty().withMessage('Job title is required'),
    body('category').optional().isIn(JOB_CATEGORIES).withMessage('Invalid category'),
    body('jobType').optional().isIn(JOB_TYPES).withMessage('Invalid job type'),
    body('status').optional().isIn(JOB_STATUSES).withMessage('Invalid job status'),
    parseSkills,
  ],
  validate,
  updateJob
);
router.delete('/:id', objectIdParam(), validate, deleteJob);
router.patch('/:id/status', objectIdParam(), [body('status').isIn(JOB_STATUSES)], validate, setJobStatus);
router.patch('/:id/flag', authorize('admin'), objectIdParam(), validate, flagJob);
router.get('/:id/applicants', objectIdParam(), validate, getJobApplicants);
router.get('/:id/ranking', objectIdParam(), validate, getJobRanking);

export default router;
