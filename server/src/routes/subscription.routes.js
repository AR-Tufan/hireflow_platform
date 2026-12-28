import { Router } from 'express';
import { protect } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { objectIdParam } from '../validators/common.js';
import {
  getPlans,
  getMySubscription,
  getMyAccess,
  getSubscriptionHistory,
  getMyCredits,
  getMyCreditTransactions,
  cancelMySubscription,
} from '../controllers/subscription.controller.js';

const router = Router();

// Public catalog: prices, features and limits are always read from MongoDB.
router.get('/plans', getPlans);

router.use(protect);
router.get('/me', getMySubscription);
router.get('/access', getMyAccess);
router.get('/history', getSubscriptionHistory);
router.get('/credits', getMyCredits);
router.get('/credits/transactions', getMyCreditTransactions);
router.post('/:id/cancel', objectIdParam('id'), validate, cancelMySubscription);

export default router;
