import SubscriptionPlan from '../models/SubscriptionPlan.js';
import Subscription from '../models/Subscription.js';
import {
  DEFAULT_PLANS,
  FREE_FEATURES_BY_ROLE,
  ROLE_FEATURES,
  BILLING_CYCLES,
  VALID_CURRENCIES,
} from '../config/subscription.js';
import { badRequest, notFound, conflict } from '../utils/apiError.js';
import { recordAudit } from './audit.service.js';

export function serializePlan(plan) {
  if (!plan) return null;
  const obj = typeof plan.toObject === 'function' ? plan.toObject() : { ...plan };
  return {
    id: obj._id,
    _id: obj._id,
    name: obj.name,
    slug: obj.slug,
    targetRole: obj.targetRole,
    price: obj.price,
    currency: obj.currency,
    billingCycle: obj.billingCycle,
    description: obj.description,
    features: Array.isArray(obj.features) ? [...obj.features] : [],
    featureDetails: Array.isArray(obj.featureDetails) ? obj.featureDetails : [],
    limits: obj.limits || {},
    aiCredits: obj.aiCredits || 0,
    isActive: obj.isActive,
    sortOrder: obj.sortOrder,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
}

function validateFeatureSet(targetRole, features, featureDetails = []) {
  const allowed = new Set(ROLE_FEATURES[targetRole]);
  const keys = [...new Set((features || []).map((key) => String(key).trim()).filter(Boolean))];
  for (const key of keys) {
    if (!allowed.has(key)) throw badRequest(`Unknown feature "${key}" for role ${targetRole}`);
  }

  const detailsMap = new Map();
  for (const item of featureDetails || []) {
    const key = String(item?.key || '').trim();
    if (!key) continue;
    if (!allowed.has(key)) throw badRequest(`Unknown feature "${key}" for role ${targetRole}`);
    detailsMap.set(key, {
      key,
      label: String(item.label || key).trim(),
      description: String(item.description || '').trim(),
    });
  }

  return {
    features: keys,
    featureDetails: keys.map((key) => detailsMap.get(key) || { key, label: key, description: '' }),
  };
}

function validatePlanFields(payload, { partial = false } = {}) {
  const data = {};
  if (payload.name !== undefined || !partial) {
    const name = String(payload.name || '').trim();
    if (!name) throw badRequest('Plan name is required');
    data.name = name;
  }
  if (payload.slug !== undefined || !partial) {
    const slug = String(payload.slug || '')
      .trim()
      .toLowerCase();
    if (!/^[a-z0-9-]+$/.test(slug)) {
      throw badRequest('Plan slug may contain only lowercase letters, numbers and hyphens');
    }
    data.slug = slug;
  }
  if (payload.targetRole !== undefined || !partial) {
    if (!['employer', 'seeker'].includes(payload.targetRole)) {
      throw badRequest('targetRole must be employer or seeker');
    }
    data.targetRole = payload.targetRole;
  }
  if (payload.price !== undefined || !partial) {
    const price = Number(payload.price);
    if (!Number.isInteger(price) || price < 0) {
      throw badRequest('Price must be a non-negative integer BDT amount');
    }
    data.price = price;
  }
  if (payload.currency !== undefined) {
    const currency = String(payload.currency || 'BDT').trim().toUpperCase();
    if (!VALID_CURRENCIES.includes(currency)) {
      throw badRequest(`currency must be one of: ${VALID_CURRENCIES.join(', ')}`);
    }
    data.currency = currency;
  }
  if (payload.billingCycle !== undefined) {
    if (!BILLING_CYCLES.includes(payload.billingCycle)) {
      throw badRequest(`billingCycle must be one of: ${BILLING_CYCLES.join(', ')}`);
    }
    data.billingCycle = payload.billingCycle;
  }
  if (payload.description !== undefined) data.description = String(payload.description || '').trim();
  if (payload.aiCredits !== undefined || !partial) {
    const credits = Number(payload.aiCredits ?? 0);
    if (!Number.isInteger(credits) || credits < 0) {
      throw badRequest('aiCredits must be a non-negative integer');
    }
    data.aiCredits = credits;
  }
  if (payload.sortOrder !== undefined) {
    const order = Number(payload.sortOrder);
    if (!Number.isFinite(order)) throw badRequest('sortOrder must be a number');
    data.sortOrder = order;
  }
  if (payload.isActive !== undefined) {
    if (typeof payload.isActive !== 'boolean') throw badRequest('isActive must be a boolean');
    data.isActive = payload.isActive;
  }
  if (payload.limits !== undefined) {
    if (!payload.limits || typeof payload.limits !== 'object' || Array.isArray(payload.limits)) {
      throw badRequest('limits must be an object');
    }
    const allowedLimits = new Set([
      'maxActiveJobs',
      'maxBulkCvFiles',
      'maxRecruiters',
      'maxAiReviewsPerMonth',
    ]);
    const limits = {};
    for (const [key, value] of Object.entries(payload.limits)) {
      if (!allowedLimits.has(key)) throw badRequest(`Unknown limit "${key}"`);
      const num = Number(value);
      if (!Number.isInteger(num) || num < 0) {
        throw badRequest(`limit "${key}" must be a non-negative integer`);
      }
      limits[key] = num;
    }
    data.limits = limits;
  }
  return data;
}

/**
 * Insert default plans into an empty collection. Uses $setOnInsert so existing
 * admin-managed prices, limits and features are never overwritten.
 */
export async function ensureDefaultPlans() {
  let inserted = 0;
  for (const plan of DEFAULT_PLANS) {
    try {
      const result = await SubscriptionPlan.updateOne(
        { slug: plan.slug },
        { $setOnInsert: plan },
        { upsert: true }
      );
      if (result.upsertedCount) inserted += 1;
    } catch (err) {
      // Concurrent upserts race on the unique slug index; the losing $setOnInsert
      // would have been a no-op because the default plan now exists.
      if (err?.code !== 11000) throw err;
    }
  }
  return inserted;
}

export async function listPlans({ targetRole, includeInactive = false } = {}) {
  const filter = {};
  if (targetRole) {
    if (!['employer', 'seeker'].includes(targetRole)) throw badRequest('Invalid targetRole');
    filter.targetRole = targetRole;
  }
  if (!includeInactive) filter.isActive = true;
  const plans = await SubscriptionPlan.find(filter).sort({ targetRole: 1, sortOrder: 1, price: 1 });
  return plans.map(serializePlan);
}

export async function getPlanById(id) {
  const plan = await SubscriptionPlan.findById(id);
  if (!plan) throw notFound('Subscription plan not found');
  return plan;
}

export async function getPlanBySlug(slug, targetRole) {
  const filter = { slug: String(slug || '').trim().toLowerCase() };
  if (targetRole) filter.targetRole = targetRole;
  const plan = await SubscriptionPlan.findOne(filter);
  if (!plan) throw notFound('Subscription plan not found');
  return plan;
}

export async function getFreeFeaturesForRole(role) {
  const fallback = FREE_FEATURES_BY_ROLE[role] || [];
  try {
    const freePlan = await SubscriptionPlan.findOne({
      targetRole: role,
      price: 0,
      isActive: true,
    }).sort({ sortOrder: 1 });
    if (freePlan && Array.isArray(freePlan.features) && freePlan.features.length) {
      const allowed = new Set(ROLE_FEATURES[role] || []);
      return [...new Set([...fallback, ...freePlan.features.filter((key) => allowed.has(key))])];
    }
  } catch {
    // Degrade safely: free entitlements must never be blocked by a DB lookup issue.
  }
  return [...fallback];
}

export async function createPlan(payload, actor = null) {
  const data = validatePlanFields(payload);
  const { features, featureDetails } = validateFeatureSet(
    data.targetRole,
    payload.features || [],
    payload.featureDetails || []
  );
  data.features = features;
  data.featureDetails = featureDetails;

  let plan;
  try {
    plan = await SubscriptionPlan.create(data);
  } catch (err) {
    if (err?.code === 11000) throw conflict('A plan with this slug already exists');
    throw err;
  }
  await recordAudit({
    actor,
    action: 'plan.created',
    targetType: 'SubscriptionPlan',
    targetId: plan._id,
    details: { slug: plan.slug, targetRole: plan.targetRole, price: plan.price, currency: plan.currency },
  });
  return serializePlan(plan);
}

export async function updatePlan(id, payload, actor = null) {
  const plan = await getPlanById(id);
  const targetRole = payload.targetRole || plan.targetRole;
  if (payload.targetRole && payload.targetRole !== plan.targetRole) {
    const used = await Subscription.exists({ plan: plan._id });
    if (used) {
      throw conflict('Cannot change targetRole of a plan that has subscriptions');
    }
  }
  const data = validatePlanFields(payload, { partial: true });

  if (payload.features !== undefined || payload.featureDetails !== undefined) {
    const { features, featureDetails } = validateFeatureSet(
      targetRole,
      payload.features !== undefined ? payload.features : plan.features,
      payload.featureDetails !== undefined ? payload.featureDetails : plan.featureDetails
    );
    data.features = features;
    data.featureDetails = featureDetails;
  }

  const updated = await SubscriptionPlan.findByIdAndUpdate(plan._id, { $set: data }, { new: true });
  await recordAudit({
    actor,
    action: 'plan.updated',
    targetType: 'SubscriptionPlan',
    targetId: plan._id,
    details: { changedFields: Object.keys(data), slug: updated.slug },
  });
  return serializePlan(updated);
}

export async function setPlanActive(id, isActive, actor = null) {
  if (typeof isActive !== 'boolean') throw badRequest('isActive must be a boolean');
  const plan = await getPlanById(id);
  const updated = await SubscriptionPlan.findByIdAndUpdate(
    plan._id,
    { $set: { isActive } },
    { new: true }
  );
  await recordAudit({
    actor,
    action: isActive ? 'plan.activated' : 'plan.deactivated',
    targetType: 'SubscriptionPlan',
    targetId: plan._id,
    details: { slug: updated.slug },
  });
  return serializePlan(updated);
}
