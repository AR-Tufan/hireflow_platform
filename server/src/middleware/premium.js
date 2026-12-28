import { asyncHandler } from '../utils/asyncHandler.js';
import { unauthorized, badRequest } from '../utils/apiError.js';
import { ROLE_FEATURES, AI_CREDIT_COSTS, aiCreditCost } from '../config/subscription.js';
import {
  assertActiveSubscription,
  assertPremiumFeature,
  assertAiCredits,
} from '../services/accessControl.service.js';

/**
 * Reusable premium guards. All of them bypass admin accounts so existing admin
 * permissions never depend on a subscription. They must run after `protect`.
 */
export const requireActiveSubscription = () =>
  asyncHandler(async (req, _res, next) => {
    if (!req.user) throw unauthorized();
    req.subscriptionAccess = await assertActiveSubscription(req.user);
    next();
  });

export const requirePremiumFeature = (featureName) => {
  if (!ROLE_FEATURES.admin.includes(featureName)) {
    throw new Error(`Unknown premium feature: ${featureName}`);
  }
  return asyncHandler(async (req, _res, next) => {
    if (!req.user) throw unauthorized();
    req.subscriptionAccess = await assertPremiumFeature(req.user, featureName);
    req.premiumFeature = featureName;
    next();
  });
};

function resolveCost(spec, req) {
  let cost;
  if (typeof spec === 'function') {
    cost = Number(spec(req));
  } else if (typeof spec === 'number') {
    cost = spec;
  } else if (typeof spec === 'string') {
    if (!(spec in AI_CREDIT_COSTS)) throw new Error(`Unknown AI credit feature: ${spec}`);
    try {
      cost = aiCreditCost(spec);
    } catch (err) {
      throw badRequest(err.message);
    }
  } else {
    throw badRequest('Invalid AI credit requirement');
  }
  if (!Number.isInteger(cost) || cost < 1) {
    throw badRequest('AI credit cost must be a positive integer');
  }
  return cost;
}

/**
 * Pre-flight check for AI credit balance. Deduction is intentionally NOT done
 * here: credits are only consumed after the server-side AI operation succeeds,
 * and only when shouldDeductAiCredits(req.subscriptionAccess) is true.
 */
export const checkAiCredits = (requiredCredits) =>
  asyncHandler(async (req, _res, next) => {
    if (!req.user) throw unauthorized();
    const cost = resolveCost(requiredCredits, req);
    req.subscriptionAccess = await assertAiCredits(req.user, cost);
    req.aiCreditCost = cost;
    next();
  });
