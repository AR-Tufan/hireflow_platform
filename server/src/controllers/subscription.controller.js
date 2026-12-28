import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';
import { badRequest } from '../utils/apiError.js';
import { listPlans } from '../services/plan.service.js';
import {
  getActiveSubscription,
  getLatestSubscription,
  listSubscriptionsForUser,
  cancelSubscription,
  serializeSubscription,
} from '../services/subscription.service.js';
import { resolveAccess } from '../services/accessControl.service.js';
import { getCreditSummary, listCreditTransactions } from '../services/credit.service.js';

export const getPlans = asyncHandler(async (req, res) => {
  const { targetRole } = req.query;
  if (targetRole !== undefined && !['employer', 'seeker'].includes(targetRole)) {
    throw badRequest('targetRole must be employer or seeker');
  }
  const plans = await listPlans({ targetRole });
  return sendSuccess(res, plans, 'Subscription plans retrieved');
});

export const getMySubscription = asyncHandler(async (req, res) => {
  const [active, latest, access] = await Promise.all([
    getActiveSubscription(req.user._id),
    getLatestSubscription(req.user._id),
    resolveAccess(req.user),
  ]);
  const subscription = active || latest;
  return sendSuccess(
    res,
    {
      subscription: subscription ? serializeSubscription(subscription) : null,
      hasActiveSubscription: Boolean(active),
      access,
    },
    'Subscription details retrieved'
  );
});

export const getMyAccess = asyncHandler(async (req, res) => {
  const access = await resolveAccess(req.user);
  return sendSuccess(res, access, 'Feature access retrieved');
});

export const getSubscriptionHistory = asyncHandler(async (req, res) => {
  const result = await listSubscriptionsForUser({
    user: req.user._id,
    page: req.query.page,
    limit: req.query.limit,
  });
  return sendSuccess(res, result.items, 'Subscription history retrieved', 200, result.meta);
});

export const getMyCredits = asyncHandler(async (req, res) => {
  const summary = await getCreditSummary(req.user._id);
  const access = await resolveAccess(req.user, { autoExpire: false });
  return sendSuccess(res, { ...summary, isPremium: access.isPremium }, 'AI credit summary retrieved');
});

export const getMyCreditTransactions = asyncHandler(async (req, res) => {
  const result = await listCreditTransactions({
    user: req.user._id,
    page: req.query.page,
    limit: req.query.limit,
    type: req.query.type,
  });
  return sendSuccess(res, result.items, 'AI credit history retrieved', 200, result.meta);
});

export const cancelMySubscription = asyncHandler(async (req, res) => {
  const subscription = await cancelSubscription({
    user: req.user,
    subscriptionId: req.params.id,
    actor: req.user,
  });
  return sendSuccess(res, subscription, 'Subscription cancelled');
});
