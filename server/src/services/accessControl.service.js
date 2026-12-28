import { ROLE_FEATURES } from '../config/subscription.js';
import { forbidden, unauthorized } from '../utils/apiError.js';
import { getActiveSubscription, serializeSubscription } from './subscription.service.js';
import { getFreeFeaturesForRole, serializePlan } from './plan.service.js';
import { getCreditBalance } from './credit.service.js';

/** Phase 4 AI endpoints must skip debitCredits() when this returns false. */
export function shouldDeductAiCredits(access) {
  return Boolean(access && !access.isAdmin && access.exemption !== 'admin');
}

/**
 * Resolve the effective entitlements for a user. Admins are always exempt from
 * subscription and credit requirements; free features are always available.
 */
export async function resolveAccess(user, { autoExpire = true } = {}) {
  if (!user) throw unauthorized();

  if (user.role === 'admin') {
    return {
      role: 'admin',
      isAdmin: true,
      isPremium: true,
      exemption: 'admin',
      features: [...ROLE_FEATURES.admin],
      freeFeatures: [...ROLE_FEATURES.admin],
      premiumFeatures: [],
      plan: null,
      subscription: null,
      aiCredits: null,
    };
  }

  const roleFeatures = new Set(ROLE_FEATURES[user.role] || []);
  const [subscription, freeFeatures] = await Promise.all([
    getActiveSubscription(user._id, { autoExpire }),
    getFreeFeaturesForRole(user.role),
  ]);

  // Always filter DB plan features against the user's actual role so a
  // misconfigured or role-edited plan can never cross role boundaries.
  const planFeatures = (subscription?.plan?.features || []).filter((feature) => roleFeatures.has(feature));
  const premiumFeatures = planFeatures.filter((feature) => !freeFeatures.includes(feature));
  const aiCredits = await getCreditBalance(user._id);

  return {
    role: user.role,
    isAdmin: false,
    isPremium: Boolean(subscription),
    exemption: null,
    features: [...new Set([...freeFeatures, ...planFeatures])],
    freeFeatures,
    premiumFeatures,
    plan: subscription ? serializePlan(subscription.plan) : null,
    subscription: subscription ? serializeSubscription(subscription) : null,
    aiCredits,
  };
}

export async function assertActiveSubscription(user) {
  const access = await resolveAccess(user);
  if (!access.isPremium) {
    throw forbidden('An active premium subscription is required for this feature');
  }
  return access;
}

export async function assertPremiumFeature(user, feature) {
  const access = await resolveAccess(user);
  if (access.isAdmin) return access;
  if (!access.isPremium || !access.premiumFeatures.includes(feature)) {
    throw forbidden(`Premium feature "${feature}" requires an active subscription`);
  }
  return access;
}

/** Pre-flight credit check only; actual deduction occurs on operation success. */
export async function assertAiCredits(user, requiredCredits) {
  const access = await resolveAccess(user);
  if (access.isAdmin) return access;
  if (!access.isPremium) {
    throw forbidden('An active premium subscription is required to use AI credits');
  }
  if (access.aiCredits < requiredCredits) {
    throw forbidden('Insufficient AI credits for this operation');
  }
  return access;
}
