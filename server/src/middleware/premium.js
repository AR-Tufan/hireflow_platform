import { asyncHandler } from '../utils/asyncHandler.js';
import { unauthorized, badRequest } from '../utils/apiError.js';
import { ROLE_FEATURES, AI_CREDIT_COSTS, aiCreditCost } from '../config/subscription.js';
import {
  assertActiveSubscription,
  assertPremiumFeature,
  assertAiCredits,
  resolveAccess,
} from '../services/accessControl.service.js';
import {
  recordPremiumFeatureUsage,
  routeUsageEventKey,
} from '../services/premiumFeatureUsage.service.js';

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
    const access = await assertPremiumFeature(req.user, featureName);
    req.subscriptionAccess = access;
    req.premiumFeature = featureName;
    if (!access.isAdmin && access.exemption !== 'admin') {
      await recordPremiumFeatureUsage({
        user: req.user._id,
        role: req.user.role,
        featureKey: featureName,
        eventKey: routeUsageEventKey({ user: req.user._id, featureKey: featureName }),
        metadata: {
          source: 'premium_feature_route',
          planSlug: access.plan?.slug || '',
          subscriptionStatus: access.subscription?.status || '',
        },
      });
    }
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

export const requireAiRankingAccess = () =>
  asyncHandler(async (req, _res, next) => {
    const requestedAi = req.body?.ai === true || req.query?.ai === 'true';
    if (!requestedAi) return next();

    req.subscriptionAccess = await assertPremiumFeature(req.user, 'advanced_insights');
    const cost = aiCreditCost('advanced_insights');
    req.subscriptionAccess = await assertAiCredits(req.user, cost);
    req.aiCreditCost = cost;
    next();
  });

export const gateAiCvAnalysis = () =>
  asyncHandler(async (req, _res, next) => {
    const access = await resolveAccess(req.user);
    req.subscriptionAccess = access;
    req.aiCvAnalysisEnabled = false;
    req.aiCreditInsufficient = false;

    if (access.isAdmin) {
      req.aiCvAnalysisEnabled = true;
      return next();
    }

    if (!access.isPremium || !access.premiumFeatures.includes('ai_cv_review')) {
      return next();
    }

    const cost = aiCreditCost('ai_cv_review');
    req.aiCreditCost = cost;
    if (access.aiCredits < cost) {
      req.aiCreditInsufficient = true;
      return next();
    }

    req.aiCvAnalysisEnabled = true;
    next();
  });
