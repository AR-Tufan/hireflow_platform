import { Router } from 'express';
import { body, query } from 'express-validator';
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
  getPlatformUsageReports,
  getPremiumSubscriptionReports,
  getPremiumFeatureUsageReports,
  exportAdminReport,
  reconcilePayments,
} from '../controllers/admin.controller.js';
import { protect, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { objectIdParam } from '../validators/common.js';
import { ALL_FEATURES, SUBSCRIPTION_STATUSES } from '../config/subscription.js';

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
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const USAGE_STATUSES = [...SUBSCRIPTION_STATUSES, 'none'];
const usageFilterRules = [
  query('role').optional().isIn(['employer', 'seeker']).withMessage('Invalid role filter'),
  query('feature').optional().isString().isIn(ALL_FEATURES).withMessage('Invalid feature filter'),
  query('subscriptionStatus').optional().isIn(USAGE_STATUSES).withMessage('Invalid subscription status filter'),
  query('status').optional().isIn(USAGE_STATUSES).withMessage('Invalid subscription status filter'),
  query('search').optional().isString().trim().isLength({ max: 100 }).withMessage('Search is too long'),
  query('sortBy').optional().isIn(['usageCount', 'lastUsedAt']).withMessage('Invalid sort field'),
  query('sortOrder').optional().isIn(['asc', 'desc']).withMessage('Invalid sort order'),
  query('page').optional().isInt({ min: 1 }).withMessage('Invalid page'),
];
const reportQueryRules = [
  query('range').optional().isIn(['7d', '30d', 'all', 'custom']).withMessage('Invalid date range'),
  query('startDate').optional().matches(DATE_ONLY).withMessage('Start date must be in YYYY-MM-DD format'),
  query('endDate').optional().matches(DATE_ONLY).withMessage('End date must be in YYYY-MM-DD format'),
  ...usageFilterRules,
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Invalid limit'),
];
const exportQueryRules = [
  ...reportQueryRules.slice(0, -1),
  query('limit').optional().isInt({ min: 1, max: 5000 }).withMessage('Invalid limit'),
  query('format').optional().isIn(['pdf', 'csv']).withMessage('Invalid export format'),
  query('report')
    .optional()
    .isIn(['platform-usage', 'premium-subscriptions', 'premium-feature-usage', 'both'])
    .withMessage('Invalid report type'),
];

router.get('/reports', reportQueryRules, validate, getReports);
router.get('/reports/platform-usage', reportQueryRules, validate, getPlatformUsageReports);
router.get('/reports/premium-subscriptions', reportQueryRules, validate, getPremiumSubscriptionReports);
router.get('/reports/premium-feature-usage', reportQueryRules, validate, getPremiumFeatureUsageReports);
router.get('/reports/export', exportQueryRules, validate, exportAdminReport);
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
