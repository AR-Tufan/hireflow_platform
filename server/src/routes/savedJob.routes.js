import { Router } from 'express';
import { body } from 'express-validator';
import {
  listSavedJobs,
  saveJob,
  unsaveJob,
  toggleSavedJob,
} from '../controllers/savedJob.controller.js';
import { protect } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { objectIdParam } from '../validators/common.js';

const router = Router();
router.use(protect);

router.get('/', listSavedJobs);
router.post(
  '/',
  [body('job').isMongoId().withMessage('Invalid job id')],
  validate,
  saveJob
);
router.post('/toggle/:jobId', objectIdParam('jobId'), validate, toggleSavedJob);
router.delete('/:jobId', objectIdParam('jobId'), validate, unsaveJob);

export default router;
