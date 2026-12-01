import { Router } from 'express';
import { body } from 'express-validator';
import {
  getAdminStats,
  listUsers,
  getRecentRegistrations,
  setUserStatus,
  listEmployers,
  verifyEmployer,
  listAdminJobs,
  removeJob,
  getReports,
} from '../controllers/admin.controller.js';
import { protect, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { objectIdParam } from '../validators/common.js';

const router = Router();
router.use(protect, authorize('admin'));

router.get('/stats', getAdminStats);
router.get('/registrations', getRecentRegistrations);
router.get('/users', listUsers);
router.patch('/users/:id/status', objectIdParam(), validate, setUserStatus);
router.get('/employers', listEmployers);
router.patch(
  '/employers/:id/verify',
  objectIdParam(),
  [body('status').optional().isIn(['verify', 'reject', 'verified', 'rejected'])],
  validate,
  verifyEmployer
);
router.get('/jobs', listAdminJobs);
router.delete('/jobs/:id', objectIdParam(), validate, removeJob);
router.get('/reports', getReports);

export default router;
