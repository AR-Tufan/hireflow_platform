import { Router } from 'express';
import { body } from 'express-validator';
import {
  getAdminStats,
  listUsers,
  getRecentRegistrations,
  setUserStatus,
  listEmployers,
  verifyEmployer,
  getEmployerDocuments,
  getEmployerDocumentFile,
  listAdminJobs,
  removeJob,
  reviewJob,
  getReports,
  reconcilePayments,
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
  [
    body('status').optional().isIn(['verify', 'reject', 'verified', 'rejected']),
    body('reason').optional().trim().isLength({ max: 500 }).withMessage('Reason is too long'),
  ],
  validate,
  verifyEmployer
);
router.get('/employers/:id/documents', objectIdParam(), validate, getEmployerDocuments);
router.get(
  '/employers/:id/documents/:documentId/file',
  [objectIdParam('id'), objectIdParam('documentId')],
  validate,
  getEmployerDocumentFile
);
router.get('/jobs', listAdminJobs);
router.patch(
  '/jobs/:id/verify',
  objectIdParam(),
  [
    body('status')
      .optional()
      .isIn(['approve', 'approved', 'verify', 'verified', 'reject', 'rejected'])
      .withMessage('Invalid review decision'),
    body('reason').optional().trim().isLength({ max: 500 }).withMessage('Reason is too long'),
  ],
  validate,
  reviewJob
);
router.delete('/jobs/:id', objectIdParam(), validate, removeJob);
router.get('/reports', getReports);
router.post(
  '/payments/reconcile',
  [
    body('olderThanMs').optional().isInt({ min: 0, max: 86400000 }),
    body('limit').optional().isInt({ min: 1, max: 100 }),
  ],
  validate,
  reconcilePayments
);

export default router;
