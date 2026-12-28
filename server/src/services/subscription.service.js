import Subscription from '../models/Subscription.js';
import User from '../models/User.js';
import { CHECKOUT_TTL_MS, addMonths, nextBillingPeriod } from '../config/subscription.js';
import { getPagination, buildMeta } from '../utils/query.js';
import { badRequest, conflict, forbidden, notFound } from '../utils/apiError.js';
import { serializePlan, getPlanById } from './plan.service.js';
import {
  allocateCreditsForPeriod,
  expireUnusedCredits,
  nextPeriodIndexForSubscription,
} from './credit.service.js';
import { recordAudit } from './audit.service.js';
import { safeErrorDetail } from '../utils/logSanitize.js';
import { runWithTransactionOrCompensation } from '../utils/dbTransaction.js';

export function serializeSubscription(doc) {
  if (!doc) return null;
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  return {
    id: obj._id,
    _id: obj._id,
    user: obj.user,
    plan: obj.plan && typeof obj.plan === 'object' && obj.plan.slug ? serializePlan(obj.plan) : obj.plan,
    userRole: obj.userRole,
    status: obj.status,
    billingCycle: obj.billingCycle,
    planSnapshot: obj.planSnapshot || {},
    startDate: obj.startDate,
    endDate: obj.endDate,
    autoRenew: obj.autoRenew,
    paymentProvider: obj.paymentProvider,
    lastPayment: obj.lastPayment,
    activatedAt: obj.activatedAt,
    cancelledAt: obj.cancelledAt,
    cancellationReason: obj.cancellationReason,
    suspendedAt: obj.suspendedAt,
    suspensionReason: obj.suspensionReason,
    creditsAllocated: obj.creditsAllocated || 0,
    creditPeriodKey: obj.creditPeriodKey || '',
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
}

function snapshotPlan(plan) {
  return {
    planId: plan._id,
    name: plan.name,
    slug: plan.slug,
    targetRole: plan.targetRole,
    price: Number(plan.price),
    currency: plan.currency,
    billingCycle: plan.billingCycle,
    features: Array.isArray(plan.features) ? [...plan.features] : [],
    aiCredits: Number(plan.aiCredits || 0),
  };
}

/** Self-heal active subscriptions whose endDate is missing or null. */
export async function repairMissingEndDate(userId, session = null) {
  const opts = { session: session || undefined };
  const broken = await Subscription.find({
    user: userId,
    status: 'active',
    $or: [{ endDate: null }, { endDate: { $exists: false } }],
  }).lean();

  const now = new Date();
  for (const sub of broken) {
    const anchor = sub.startDate || sub.createdAt || now;
    const expectedEnd = addMonths(anchor, 1);
    if (expectedEnd <= now) {
      const updated = await Subscription.findOneAndUpdate(
        { _id: sub._id, status: 'active' },
        { $set: { status: 'expired' } },
        { new: true, ...opts }
      );
      if (updated) {
        await expireUnusedCredits({
          user: userId,
          referenceId: `expiry:${sub._id}:${sub.creditPeriodKey || 'P0'}:repaired`,
          subscriptionId: sub._id,
          session,
          excludeSubscriptionId: sub._id,
        });
        await recordAudit({
          action: 'subscription.expired',
          targetType: 'Subscription',
          targetId: sub._id,
          details: { userId, previousStatus: 'active' },
        });
      }
    } else {
      await Subscription.updateOne(
        { _id: sub._id, status: 'active' },
        { $set: { endDate: expectedEnd } },
        opts
      );
    }
  }
}

async function expireForUser(userId, session = null) {
  const now = new Date();
  const opts = { session: session || undefined };

  // Fast path for the hot access check: no writes (and no repair scan) when
  // there is nothing to expire, repair or clean up for this user.
  const needsWork = await Subscription.exists({
    user: userId,
    $or: [
      { status: 'active', endDate: { $lte: now } },
      { status: 'active', $or: [{ endDate: null }, { endDate: { $exists: false } }] },
      { status: 'pending', createdAt: { $lt: new Date(now.getTime() - CHECKOUT_TTL_MS) } },
    ],
  });
  if (!needsWork) return;

  await repairMissingEndDate(userId, session);
  const expired = await Subscription.findOneAndUpdate(
    { user: userId, status: 'active', endDate: { $lte: now } },
    { $set: { status: 'expired' } },
    { new: true, ...opts }
  );
  if (expired) {
    await expireUnusedCredits({
      user: userId,
      referenceId: `expiry:${expired._id}:${expired.creditPeriodKey || 'P0'}`,
      subscriptionId: expired._id,
      session,
      excludeSubscriptionId: expired._id,
    });
    await recordAudit({
      action: 'subscription.expired',
      targetType: 'Subscription',
      targetId: expired._id,
      details: { userId, endDate: expired.endDate },
    });
  }

  await Subscription.updateMany(
    {
      user: userId,
      status: 'pending',
      createdAt: { $lt: new Date(now.getTime() - CHECKOUT_TTL_MS) },
    },
    {
      $set: { status: 'cancelled', cancelledAt: now, cancellationReason: 'checkout_expired' },
    },
    opts
  );
}

/** Expire stale active and abandoned pending subscriptions across all users. */
export async function expireStaleSubscriptions() {
  const now = new Date();
  let expiredCount = 0;

  const missingEndDate = await Subscription.find({
    status: 'active',
    $or: [{ endDate: null }, { endDate: { $exists: false } }],
  })
    .select('user')
    .lean();
  for (const item of missingEndDate) await repairMissingEndDate(item.user);

  const stale = await Subscription.find({ status: 'active', endDate: { $lte: now } }).select(
    '_id user creditPeriodKey'
  );
  for (const item of stale) {
    const updated = await Subscription.findOneAndUpdate(
      { _id: item._id, status: 'active' },
      { $set: { status: 'expired' } },
      { new: true }
    );
    if (!updated) continue;
    expiredCount += 1;
    await expireUnusedCredits({
      user: item.user,
      referenceId: `expiry:${item._id}:${item.creditPeriodKey || 'P0'}`,
      subscriptionId: item._id,
      excludeSubscriptionId: item._id,
    });
    await recordAudit({
      action: 'subscription.expired',
      targetType: 'Subscription',
      targetId: item._id,
      details: { userId: item.user },
    });
  }

  const result = await Subscription.updateMany(
    { status: 'pending', createdAt: { $lt: new Date(now.getTime() - CHECKOUT_TTL_MS) } },
    { $set: { status: 'cancelled', cancelledAt: now, cancellationReason: 'checkout_expired' } }
  );
  return { expired: expiredCount, abandonedCheckouts: result.modifiedCount };
}

export async function getActiveSubscription(userId, { autoExpire = true } = {}) {
  if (autoExpire) await expireForUser(userId);
  return Subscription.findOne({
    user: userId,
    status: 'active',
    endDate: { $gt: new Date() },
  })
    .sort({ endDate: -1 })
    .populate('plan');
}

export async function getLatestSubscription(userId) {
  return Subscription.findOne({ user: userId }).sort({ createdAt: -1 }).populate('plan');
}

export async function listSubscriptionsForUser({ user, page = 1, limit = 10 }) {
  const { page: p, limit: l, skip } = getPagination({ page, limit });
  const filter = { user };
  const [items, total] = await Promise.all([
    Subscription.find(filter).sort({ createdAt: -1 }).skip(skip).limit(l).populate('plan').lean(),
    Subscription.countDocuments(filter),
  ]);
  return {
    items: items.map((item) => serializeSubscription(item)),
    meta: buildMeta(total, p, l),
  };
}

export async function listSubscriptions(query = {}) {
  const { page, limit, skip } = getPagination(query);
  const filter = {};
  if (query.user) filter.user = query.user;
  if (query.status) filter.status = query.status;
  if (query.userRole) filter.userRole = query.userRole;
  if (query.plan) filter.plan = query.plan;

  const [items, total] = await Promise.all([
    Subscription.find(filter).sort({ createdAt: -1 }).skip(skip).limit(l).populate('plan').lean(),
    Subscription.countDocuments(filter),
  ]);
  return {
    items: items.map((item) => serializeSubscription(item)),
    meta: buildMeta(total, page, limit),
  };
}

/**
 * Create a pending checkout slot with a checkout-time snapshot of the plan.
 * No payment verification or activation happens here — Phase 3's payment
 * service owns gateway calls.
 */
export async function createPendingSubscription({ user, planId, provider = 'sslcommerz' }) {
  if (!user || user.role === 'admin') {
    throw badRequest('Admin accounts do not require a subscription');
  }
  if (!['employer', 'seeker'].includes(user.role)) {
    throw forbidden('Subscriptions are available only to employers and job seekers');
  }

  return runWithTransactionOrCompensation({
    callback: async (session) => {
      const plan = await getPlanById(planId);
      if (!plan.isActive) throw badRequest('This subscription plan is not available');
      if (plan.targetRole !== user.role) throw forbidden('This plan is not available for your role');
      if (Number(plan.price) <= 0) throw badRequest('Free plans do not require checkout');

      await expireForUser(user._id, session);

      const existing = await Subscription.findOne({
        user: user._id,
        status: { $in: ['active', 'pending'] },
      }).session(session || undefined);
      if (existing) {
        throw conflict(
          existing.status === 'active'
            ? 'You already have an active subscription'
            : 'An unpaid checkout is already in progress'
        );
      }

      let subscription;
      try {
        const [doc] = await Subscription.create(
          [
            {
              user: user._id,
              plan: plan._id,
              userRole: user.role,
              status: 'pending',
              billingCycle: plan.billingCycle,
              planSnapshot: snapshotPlan(plan),
              autoRenew: false,
              paymentProvider: provider,
            },
          ],
          { session: session || undefined }
        );
        subscription = doc;
      } catch (err) {
        if (err?.code === 11000) {
          throw conflict('You already have an active or pending subscription');
        }
        throw err;
      }

      await recordAudit({
        actor: user._id,
        action: 'subscription.checkout_created',
        targetType: 'Subscription',
        targetId: subscription._id,
        details: { planSlug: plan.slug, price: plan.price, currency: plan.currency, provider },
      });

      return serializeSubscription(await subscription.populate('plan'));
    },
  });
}

/**
 * Internal activation entry point reserved for Phase 3's verified payment flow.
 * Requires an already-verified, paid Payment matching the checkout snapshot,
 * an unexpired checkout TTL, and an active role-matching plan.
 */
export async function activateSubscription({ subscriptionId, payment, actor = null, session = null }) {
  if (!payment || payment.status !== 'paid' || !payment.verifiedAt) {
    throw badRequest('Subscription cannot be activated without a verified payment');
  }

  const execute = async (activeSession) => {
    const opts = { session: activeSession || undefined };
    const sub = await Subscription.findById(subscriptionId).populate('plan').session(activeSession || undefined);
    if (!sub) throw notFound('Subscription not found');
    const account = await User.findById(sub.user).select('role').session(activeSession || undefined);
    if (!account || account.role !== sub.userRole || account.role !== sub.planSnapshot?.targetRole) {
      throw forbidden('Account role no longer matches the checkout plan role');
    }
    if (String(sub.user) !== String(payment.user)) throw badRequest('Payment does not belong to this subscription user');
    if (String(sub._id) !== String(payment.subscription)) throw badRequest('Payment does not belong to this subscription');

    const checkoutPlan = sub.planSnapshot?.price !== undefined ? sub.planSnapshot : sub.plan;
    if (Number(payment.amount) !== Number(checkoutPlan.price) || payment.currency !== checkoutPlan.currency) {
      throw badRequest('Verified payment amount or currency does not match the checkout');
    }
    if (sub.createdAt && new Date(sub.createdAt).getTime() < Date.now() - CHECKOUT_TTL_MS) {
      throw conflict('Checkout has expired; a new checkout is required');
    }
    if (!sub.plan?.isActive) throw badRequest('This subscription plan is no longer available');
    if (sub.plan.targetRole !== sub.userRole || (sub.planSnapshot?.targetRole && sub.planSnapshot.targetRole !== sub.userRole)) {
      throw forbidden('Plan role does not match the account role');
    }

    // Idempotent for duplicate verified-payment callbacks.
    if (sub.status === 'active' && String(sub.lastPayment) === String(payment._id)) {
      return serializeSubscription(sub);
    }

    const now = new Date();
    const startDate = now;
    const endDate = addMonths(startDate, 1);

    let activated;
    try {
      activated = await Subscription.findOneAndUpdate(
        { _id: sub._id, status: 'pending', user: payment.user, plan: sub.plan._id },
        {
          $set: {
            status: 'active',
            startDate,
            endDate,
            activatedAt: now,
            lastPayment: payment._id,
            creditPeriodKey: '',
          },
          $unset: { cancellationReason: 1 },
        },
        { new: true, ...opts }
      ).populate('plan');
    } catch (err) {
      if (err?.code === 11000) throw conflict('User already has an active subscription');
      throw err;
    }

    if (!activated) {
      const current = await Subscription.findById(sub._id).session(activeSession || undefined);
      if (current?.status === 'active' && String(current.lastPayment) === String(payment._id)) {
        return serializeSubscription(await current.populate('plan'));
      }
      throw conflict('Subscription is not in a pending state');
    }

    await allocateCreditsForPeriod({
      user: activated.user,
      subscription: activated,
      periodIndex: 0,
      actor,
      session: activeSession,
    });

    await recordAudit({
      actor,
      action: 'subscription.activated',
      targetType: 'Subscription',
      targetId: activated._id,
      details: {
        userId: activated.user,
        planSlug: activated.plan.slug,
        paymentId: payment._id,
        endDate,
      },
    });

    const finalSub = await Subscription.findById(activated._id).populate('plan').session(activeSession || undefined);
    return serializeSubscription(finalSub);
  };

  if (session) return execute(session);

  return runWithTransactionOrCompensation({
    callback: execute,
    compensate: async () => {
      // Standalone fallback: undo the pending -> active transition if credit
      // allocation failed after it committed.
      await Subscription.updateOne(
        { _id: subscriptionId, status: 'active', lastPayment: payment._id },
        { $set: { status: 'pending', lastPayment: null }, $unset: { startDate: 1, endDate: 1, activatedAt: 1 } }
      ).catch((err) => console.error('[subscription] Activation compensation failed:', safeErrorDetail(err)));
    },
  });
}

export async function cancelSubscription({ user, subscriptionId, actor = null }) {
  let previousStatus = null;
  const run = async (session) => {
    const opts = { session: session || undefined };
    const sub = await Subscription.findById(subscriptionId).session(session || undefined);
    if (!sub) throw notFound('Subscription not found');

    const isAdmin = actor?.role === 'admin';
    if (!isAdmin && String(sub.user) !== String(user?._id || user)) {
      throw forbidden('You can only cancel your own subscription');
    }
    if (!['active', 'pending', 'suspended'].includes(sub.status)) {
      throw badRequest('This subscription cannot be cancelled');
    }

    const now = new Date();
    // new:false returns the exact document matched by this atomic update, so a
    // concurrent pending -> active activation cannot hide the true status.
    const previous = await Subscription.findOneAndUpdate(
      { _id: sub._id, status: { $in: ['active', 'pending', 'suspended'] } },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: now,
          cancellationReason:
            isAdmin && actor?._id?.toString() !== sub.user.toString() ? 'admin_cancelled' : 'user_cancelled',
        },
      },
      { new: false, ...opts }
    );

    if (!previous) throw conflict('Subscription status changed; please retry');
    previousStatus = previous.status;

    // Forfeit credits only when this atomic update actually transitioned an
    // active subscription; excludeSubscriptionId protects any other open sub.
    if (previous.status === 'active') {
      await expireUnusedCredits({
        user: sub.user,
        referenceId: `expiry:${sub._id}:${previous.creditPeriodKey || 'P0'}:cancelled`,
        subscriptionId: sub._id,
        session,
        excludeSubscriptionId: sub._id,
      });
    }

    const cancelled = await Subscription.findById(sub._id).populate('plan').session(session || undefined);
    await recordAudit({
      actor: actor?._id || sub.user,
      action: 'subscription.cancelled',
      targetType: 'Subscription',
      targetId: sub._id,
      details: { previousStatus, userId: sub.user },
    });

    return serializeSubscription(cancelled);
  };

  return runWithTransactionOrCompensation({
    callback: run,
    compensate: async () => {
      if (!previousStatus) return;
      await Subscription.updateOne(
        { _id: subscriptionId, status: 'cancelled' },
        { $set: { status: previousStatus }, $unset: { cancelledAt: 1, cancellationReason: 1 } }
      ).catch((err) => console.error('[subscription] Cancellation compensation failed:', safeErrorDetail(err)));
    },
  });
}

export async function suspendSubscription({ subscriptionId, reason = '', actor }) {
  let previousStatus = null;
  const run = async (session) => {
    const opts = { session: session || undefined };
    const sub = await Subscription.findById(subscriptionId).session(session || undefined);
    if (!sub) throw notFound('Subscription not found');
    if (!['active', 'pending'].includes(sub.status)) {
      throw badRequest('Only active or pending subscriptions can be suspended');
    }

    const suspensionReason = String(reason || '').trim().slice(0, 300);
    const previous = await Subscription.findOneAndUpdate(
      { _id: sub._id, status: { $in: ['active', 'pending'] } },
      {
        $set: {
          status: 'suspended',
          suspendedAt: new Date(),
          suspensionReason,
        },
      },
      { new: false, ...opts }
    );

    if (!previous) throw conflict('Subscription status changed; please retry');
    previousStatus = previous.status;

    if (previous.status === 'active') {
      await expireUnusedCredits({
        user: sub.user,
        referenceId: `expiry:${sub._id}:${previous.creditPeriodKey || 'P0'}:suspended`,
        subscriptionId: sub._id,
        session,
        excludeSubscriptionId: sub._id,
      });
    }

    const suspended = await Subscription.findById(sub._id).populate('plan').session(session || undefined);
    await recordAudit({
      actor: actor?._id || null,
      action: 'subscription.suspended',
      targetType: 'Subscription',
      targetId: sub._id,
      details: { previousStatus, reason: suspensionReason, userId: sub.user },
    });

    return serializeSubscription(suspended);
  };

  return runWithTransactionOrCompensation({
    callback: run,
    compensate: async () => {
      if (!previousStatus) return;
      await Subscription.updateOne(
        { _id: subscriptionId, status: 'suspended' },
        { $set: { status: previousStatus }, $unset: { suspendedAt: 1, suspensionReason: 1 } }
      ).catch((err) => console.error('[subscription] Suspension compensation failed:', safeErrorDetail(err)));
    },
  });
}

/**
 * Admin-only manual reactivation of a suspended/cancelled/expired subscription.
 * Requires an explicit audit reason and explicit payment waiver; no payment
 * verification is performed by this path.
 */
export async function adminActivateSubscription({ subscriptionId, actor, reason = '', waivePayment = false }) {
  if (actor?.role !== 'admin') throw forbidden('Admin access is required for manual activation');
  if (!waivePayment) throw forbidden('Manual activation requires an explicit payment waiver');
  const auditReason = String(reason || '').trim().slice(0, 300);
  if (!auditReason) throw badRequest('Manual activation requires an explicit audit reason');

  let previousStatus = null;
  const run = async (session) => {
    const opts = { session: session || undefined };
    const sub = await Subscription.findById(subscriptionId).populate('plan').session(session || undefined);
    if (!sub) throw notFound('Subscription not found');
    const account = await User.findById(sub.user).select('role').session(session || undefined);
    if (!account || account.role !== sub.userRole || account.role !== sub.planSnapshot?.targetRole) {
      throw forbidden('Account role no longer matches the subscription role');
    }
    if (!['suspended', 'cancelled', 'expired'].includes(sub.status)) {
      throw badRequest('Only suspended, cancelled or expired subscriptions can be reactivated');
    }
    if (!sub.plan?.isActive) throw badRequest('This subscription plan is no longer available');
    if (sub.plan.targetRole !== sub.userRole) {
      throw forbidden('Plan role does not match the account role');
    }

    const open = await Subscription.findOne({
      user: sub.user,
      status: { $in: ['active', 'pending'] },
    }).session(session || undefined);
    if (open) throw conflict('User already has an active or pending subscription');

    const now = new Date();
    const nextPeriod = nextPeriodIndexForSubscription(sub);

    let previous;
    try {
      // new:false captures the exact status replaced by this atomic update so
      // compensation restores the original state and never runs on pre-write errors.
      previous = await Subscription.findOneAndUpdate(
        { _id: sub._id, status: { $in: ['suspended', 'cancelled', 'expired'] } },
        {
          $set: {
            status: 'active',
            startDate: now,
            endDate: addMonths(now, 1),
            activatedAt: now,
            suspensionReason: '',
            cancellationReason: '',
          },
          $unset: { suspendedAt: 1, cancelledAt: 1 },
        },
        { new: false, ...opts }
      );
    } catch (err) {
      if (err?.code === 11000) throw conflict('User already has an active subscription');
      throw err;
    }

    if (!previous) throw conflict('Subscription status changed; please retry');
    previousStatus = previous.status;
    const activated = await Subscription.findById(sub._id).populate('plan').session(session || undefined);

    await allocateCreditsForPeriod({
      user: activated.user,
      subscription: activated,
      periodIndex: nextPeriod,
      actor: actor._id || null,
      session,
    });

    await recordAudit({
      actor: actor._id || null,
      action: 'subscription.admin_activated',
      targetType: 'Subscription',
      targetId: activated._id,
      details: {
        userId: activated.user,
        planSlug: activated.plan.slug,
        periodIndex: nextPeriod,
        reason: auditReason,
        adminJustification: auditReason,
        waivePayment,
      },
    });

    const finalSub = await Subscription.findById(activated._id).populate('plan').session(session || undefined);
    return serializeSubscription(finalSub);
  };

  return runWithTransactionOrCompensation({
    callback: run,
    compensate: async () => {
      if (!previousStatus) return;
      await Subscription.updateOne(
        { _id: subscriptionId, status: 'active' },
        { $set: { status: previousStatus }, $unset: { startDate: 1, endDate: 1, activatedAt: 1 } }
      ).catch((err) => console.error('[subscription] Admin activation compensation failed:', safeErrorDetail(err)));
    },
  });
}

/** Compute the next one-month billing window without charging or modifying data. */
export function getRenewalWindow(subscription) {
  return nextBillingPeriod(subscription?.startDate, subscription?.endDate);
}
