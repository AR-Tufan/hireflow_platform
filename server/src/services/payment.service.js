import { ApiError, badRequest, conflict, forbidden, notFound } from '../utils/apiError.js';
import { safeErrorDetail } from '../utils/logSanitize.js';
import { env } from '../config/env.js';
import {
  createPendingSubscription,
  activateSubscription,
  cancelSubscription,
  serializeSubscription,
} from './subscription.service.js';
import { recordAudit } from './audit.service.js';
import Payment from '../models/Payment.js';
import Subscription from '../models/Subscription.js';
import { sslcommerzClient } from './sslcommerz.service.js';
import { buildCallbackUrls, buildTransactionId } from '../config/sslcommerz.js';
import { CHECKOUT_TTL_MS } from '../config/subscription.js';

const RECONCILIATION_LOCK_MS = 5 * 60 * 1000;
const DEFAULT_RECONCILIATION_OLDER_THAN_MS = 5 * 60 * 1000;
const DEFAULT_RECONCILIATION_LIMIT = 50;

function resolveFrontendOrigin() {
  const candidates = [];
  if (typeof env.frontendUrl === 'string' && env.frontendUrl.trim()) candidates.push(env.frontendUrl.trim());
  if (Array.isArray(env.clientUrls) && env.clientUrls.length) candidates.push(env.clientUrls[0].trim());
  candidates.push('http://localhost:5173');
  for (const value of candidates) {
    try {
      const parsed = new URL(value);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.origin;
    } catch {
      // skip invalid
    }
  }
  throw new ApiError(503, 'Frontend redirect origin is not configured');
}

function buildRedirectUrl(path) {
  return `${resolveFrontendOrigin()}${path}`;
}

/**
 * Create a checkout intent: pending Subscription + pending Payment, then
 * request a sandbox gateway session from SSLCommerz.
 *
 * Returns { subscription, payment, gatewayPageUrl, sessionKey }.
 * The frontend redirects the browser to gatewayPageUrl.
 */
export async function createCheckout({
  user,
  planId,
  ip = '',
  gatewayClient = sslcommerzClient,
  transactionId,
  cancelSubscriptionImpl = cancelSubscription,
}) {
  if (!user || user.role === 'admin') {
    throw badRequest('Admin accounts do not require a subscription');
  }
  if (!['employer', 'seeker'].includes(user.role)) {
    throw badRequest('Subscriptions are available only to employers and job seekers');
  }

  let subscription;
  let payment;

  try {
    subscription = await createPendingSubscription({
      user,
      planId,
      provider: 'sslcommerz',
    });

    const snapshot = subscription.planSnapshot || {};
    const generatedTranId = transactionId || buildTransactionId();
    payment = await Payment.create({
      user: user._id,
      subscription: subscription._id,
      transactionId: generatedTranId,
      provider: 'sslcommerz',
      planSnapshot: {
        planId: snapshot.planId,
        name: snapshot.name,
        slug: snapshot.slug,
        targetRole: snapshot.targetRole,
        price: snapshot.price,
        currency: snapshot.currency,
        billingCycle: snapshot.billingCycle,
        features: Array.isArray(snapshot.features) ? [...snapshot.features] : [],
        aiCredits: Number(snapshot.aiCredits || 0),
      },
      amount: snapshot.price,
      currency: snapshot.currency,
      status: 'pending',
      metadata: { source: 'checkout', ip: String(ip || '').slice(0, 64) },
    });

    const callbackUrls = buildCallbackUrls(env.backendUrl, env.nodeEnv);
    const gateway = await gatewayClient.initiateSession({
      transactionId: generatedTranId,
      amount: payment.amount,
      currency: payment.currency,
      subscriptionId: subscription._id.toString(),
      userId: user._id.toString(),
      customer: {
        name: user.name || 'HireFlow Customer',
        email: user.email || 'customer@hireflow.test',
        phone: user.phone || '01700000000',
        address: user.location || 'Dhaka',
        city: user.location || 'Dhaka',
      },
      callbackUrls,
    });

    if (!gateway || typeof gateway.gatewayPageUrl !== 'string' || !gateway.gatewayPageUrl) {
      throw new ApiError(503, 'Payment gateway returned an invalid response');
    }

    await recordAudit({
      actor: user._id,
      action: 'payment.checkout_created',
      targetType: 'Payment',
      targetId: payment._id,
      details: {
        planSlug: snapshot.slug,
        amount: payment.amount,
        currency: payment.currency,
      },
    });

    return {
      subscription,
      payment,
      gatewayPageUrl: gateway.gatewayPageUrl,
      sessionKey: gateway.sessionKey || '',
    };
  } catch (err) {
    if (payment) {
      try {
        await Payment.updateOne(
          { _id: payment._id, status: 'pending' },
          {
            $set: {
              status: 'failed',
              failureReason: 'Gateway initiation failed',
              cleanupRequired: true,
              cleanupAttemptedAt: new Date(),
            },
          }
        );
      } catch (updateErr) {
        console.error('[payment] Failed to mark checkout payment as failed:', safeErrorDetail(updateErr));
      }
    }
    if (subscription) {
      try {
        await cancelSubscriptionImpl({ user, subscriptionId: subscription._id, actor: user });
        await Payment.updateOne(
          { _id: payment?._id, status: 'failed' },
          { $set: { cleanupRequired: false, cleanupAttemptedAt: new Date() } }
        );
      } catch (cancelErr) {
        console.error('[payment] Failed to cancel checkout after gateway error:', safeErrorDetail(cancelErr));
      }
    }
    throw err;
  }
}

/**
 * Retry cancellation for a failed checkout whose pending Subscription cleanup
 * was interrupted. Only pending checkouts are cancelled; active subscriptions
 * are never touched by this reconciliation path.
 */
export async function reconcileFailedCheckout({
  paymentId,
  cancelSubscriptionImpl = cancelSubscription,
}) {
  const payment = await Payment.findById(paymentId);
  if (!payment) throw notFound('Payment not found');
  if (payment.status !== 'failed' || !payment.cleanupRequired) {
    return { reconciled: false, status: payment.status, cleanupRequired: false };
  }

  const subscription = await Subscription.findById(payment.subscription);
  if (!subscription) throw notFound('Subscription not found');

  if (subscription.status === 'cancelled') {
    await Payment.updateOne(
      { _id: payment._id, status: 'failed' },
      { $set: { cleanupRequired: false, cleanupAttemptedAt: new Date() } }
    );
    return { reconciled: true, status: 'cancelled', cleanupRequired: false };
  }

  if (subscription.status !== 'pending') {
    return { reconciled: false, status: subscription.status, cleanupRequired: true };
  }

  await cancelSubscriptionImpl({
    user: subscription.user,
    subscriptionId: subscription._id,
    actor: null,
  });
  await Payment.updateOne(
    { _id: payment._id, status: 'failed' },
    { $set: { cleanupRequired: false, cleanupAttemptedAt: new Date() } }
  );
  return { reconciled: true, status: 'cancelled', cleanupRequired: false };
}

function isCheckoutExpired(subscription) {
  if (!subscription?.createdAt) return false;
  return new Date(subscription.createdAt).getTime() < Date.now() - CHECKOUT_TTL_MS;
}

function sameId(left, right) {
  if (!left || !right) return false;
  return String(left) === String(right);
}

function gatewayAmountCandidates(validation) {
  return [validation?.amount, validation?.currencyAmount].filter(
    (value) => typeof value === 'number' && Number.isFinite(value)
  );
}

function gatewayCurrencyCandidates(validation) {
  return [validation?.currency, validation?.currencyType]
    .filter((value) => typeof value === 'string' && value.trim())
    .map((value) => value.trim().toUpperCase());
}

function assertGatewayMatchesPayment({ validation, payment, transactionId }) {
  const status = String(validation?.status || '').toUpperCase();
  if (!['VALID', 'VALIDATED'].includes(status)) {
    throw badRequest('Payment gateway did not confirm a valid payment');
  }
  if (validation.tranId !== transactionId) {
    throw badRequest('Gateway transaction ID does not match the payment record');
  }
  if (validation.riskLevel !== 0) {
    throw badRequest('Payment risk level is unknown or risky');
  }

  const expectedAmount = Number(payment.planSnapshot?.price);
  const amountCandidates = gatewayAmountCandidates(validation);
  if (
    !amountCandidates.length ||
    amountCandidates.some((amount) => amount !== expectedAmount)
  ) {
    throw badRequest('Gateway payment amount does not match the checkout');
  }

  const expectedCurrency = String(payment.planSnapshot?.currency || '').toUpperCase();
  const currencyCandidates = gatewayCurrencyCandidates(validation);
  if (
    !currencyCandidates.length ||
    currencyCandidates.some((currency) => currency !== expectedCurrency)
  ) {
    throw badRequest('Gateway payment currency does not match the checkout');
  }
}

async function rejectInvalidPayment(payment, reason) {
  await Payment.updateOne(
    { _id: payment._id, status: 'pending' },
    { $set: { status: 'failed', failureReason: reason } }
  );
  throw badRequest(reason);
}

function assertCheckoutSnapshots(payment, subscription) {
  const paymentSnapshot = payment.planSnapshot || {};
  const subscriptionSnapshot = subscription.planSnapshot || {};
  const expectedAmount = Number(paymentSnapshot.price);
  const expectedCurrency = String(paymentSnapshot.currency || '').toUpperCase();

  if (
    !Number.isFinite(expectedAmount) ||
    !expectedCurrency ||
    Number(payment.amount) !== expectedAmount ||
    String(payment.currency || '').toUpperCase() !== expectedCurrency ||
    Number(subscriptionSnapshot.price) !== expectedAmount ||
    String(subscriptionSnapshot.currency || '').toUpperCase() !== expectedCurrency
  ) {
    throw badRequest('Payment amount or currency does not match the checkout snapshot');
  }

  if (
    paymentSnapshot.planId &&
    subscriptionSnapshot.planId &&
    !sameId(paymentSnapshot.planId, subscriptionSnapshot.planId)
  ) {
    throw badRequest('Payment plan snapshot does not match the subscription checkout');
  }
}

async function markPaymentPaid({ payment, validation, valId }) {
  const validationId = valId || validation.valId || payment.validationId;
  const update = {
    status: 'paid',
    verifiedAt: new Date(),
    failureReason: '',
    providerTransactionId: validation.tranId,
  };
  if (validationId) update.validationId = validationId;

  const paid = await Payment.findOneAndUpdate(
    { _id: payment._id, status: 'pending' },
    { $set: update },
    { new: true }
  );
  if (paid) return paid;

  const current = await Payment.findById(payment._id);
  if (current?.status === 'paid' && current.verifiedAt) return current;
  throw conflict('Payment settlement state changed; please retry');
}

async function settleExistingPayment({ payment, subscription, actor }) {
  if (payment.status === 'paid' && payment.verifiedAt) {
    if (subscription.status === 'active' && sameId(subscription.lastPayment, payment._id)) {
      return {
        subscription: serializeSubscription(subscription),
        payment,
        status: 'already_processed',
      };
    }
    if (subscription.status === 'pending' && isCheckoutExpired(subscription)) {
      return {
        subscription: serializeSubscription(subscription),
        payment,
        status: 'expired_reconciliation',
      };
    }
    if (subscription.status === 'pending') {
      const activated = await activateSubscription({
        subscriptionId: subscription._id,
        payment,
        actor,
      });
      return { subscription: activated, payment, status: 'paid' };
    }
    throw conflict('Paid payment cannot be applied to the current subscription state');
  }

  if (payment.status !== 'pending') {
    throw badRequest('Payment is not pending and cannot be settled');
  }
  return null;
}

/**
 * Server-side SSLCommerz validation and settlement.
 *
 * This function never trusts frontend status/amount/currency. It loads the
 * existing Payment by server transaction ID, validates with SSLCommerz, checks
 * immutable checkout snapshots and ownership, then marks the Payment paid and
 * activates the pending Subscription through the existing lifecycle service.
 */
export async function verifyAndSettle({
  transactionId,
  valId,
  actor = null,
  gatewayClient = sslcommerzClient,
}) {
  if (!transactionId) throw badRequest('Payment transaction ID is required');

  const payment = await Payment.findOne({ transactionId });
  if (!payment) throw notFound('Payment record not found');

  const subscription = await Subscription.findById(payment.subscription).populate('plan');
  if (!subscription) throw notFound('Subscription not found');

  if (actor && !sameId(actor._id || actor, payment.user)) {
    throw forbidden('You can only verify your own payment');
  }
  if (!sameId(payment.user, subscription.user) || !sameId(payment.subscription, subscription._id)) {
    throw forbidden('Payment ownership does not match the subscription');
  }

  assertCheckoutSnapshots(payment, subscription);

  const existing = await settleExistingPayment({ payment, subscription, actor });
  if (existing) return existing;

  let validation;
  if (valId) {
    validation = await gatewayClient.validateByValId(valId);
  } else {
    validation = await gatewayClient.validateByTranId(transactionId);
  }

  try {
    assertGatewayMatchesPayment({ validation, payment, transactionId });
  } catch (err) {
    await rejectInvalidPayment(payment, err.message);
  }

  const paidPayment = await markPaymentPaid({ payment, validation, valId });

  await recordAudit({
    actor: actor || payment.user,
    action: 'payment.verified',
    targetType: 'Payment',
    targetId: payment._id,
    details: {
      amount: paidPayment.amount,
      currency: paidPayment.currency,
      provider: paidPayment.provider,
      status: paidPayment.status,
      transactionId: paidPayment.transactionId,
    },
  });

  if (isCheckoutExpired(subscription)) {
    return {
      subscription: serializeSubscription(subscription),
      payment: paidPayment,
      status: 'expired_reconciliation',
    };
  }

  const activated = await activateSubscription({
    subscriptionId: subscription._id,
    payment: paidPayment,
    actor,
  });
  return { subscription: activated, payment: paidPayment, status: 'paid' };
}

/**
 * Compatibility entry point for existing callback controllers. Frontend status,
 * amount and currency are ignored; settlement always uses server validation.
 */
export async function verifyAndActivate({ transactionId, valId, actor = null }) {
  const result = await verifyAndSettle({ transactionId, valId, actor });
  return result.status === 'already_processed' ? { ...result, status: 'paid' } : result;
}

export async function markPaymentCallbackOutcome({ transactionId, outcome }) {
  if (!transactionId) throw badRequest('Payment transaction ID is required');
  if (!['failed', 'cancelled'].includes(outcome)) {
    throw badRequest('Invalid payment callback outcome');
  }

  const payment = await Payment.findOne({ transactionId });
  if (!payment) throw notFound('Payment record not found');
  if (payment.status === 'paid') {
    return { payment, status: 'already_paid' };
  }
  if (payment.status === outcome) {
    return { payment, status: outcome };
  }
  if (payment.status !== 'pending') {
    throw conflict('Payment callback outcome conflicts with the current payment state');
  }

  const updated = await Payment.findOneAndUpdate(
    { _id: payment._id, status: 'pending' },
    {
      $set: {
        status: outcome,
        failureReason: outcome === 'failed' ? 'Gateway reported payment failure' : 'Gateway reported payment cancellation',
      },
    },
    { new: true }
  );
  if (!updated) {
    const current = await Payment.findById(payment._id);
    if (current?.status === outcome) return { payment: current, status: outcome };
    throw conflict('Payment callback state changed; please retry');
  }
  return { payment: updated, status: outcome };
}

export async function processIpn({ payload, gatewayClient = sslcommerzClient }) {
  if (!gatewayClient?.verifySignature || !gatewayClient.verifySignature(payload)) {
    return { acknowledged: false, reason: 'invalid_signature' };
  }

  const transactionId = typeof payload?.tran_id === 'string' ? payload.tran_id.trim() : '';
  const valId = typeof payload?.val_id === 'string' ? payload.val_id.trim() : '';
  const gatewayStatus = String(payload?.status || '').trim().toUpperCase();
  if (!transactionId) {
    return { acknowledged: false, reason: 'missing_transaction_id' };
  }

  try {
    if (gatewayStatus === 'VALID' || gatewayStatus === 'VALIDATED') {
      const result = await verifyAndSettle({
        transactionId,
        valId: valId || undefined,
        gatewayClient,
      });
      return { acknowledged: true, status: result.status };
    }
    if (gatewayStatus === 'FAILED' || gatewayStatus === 'CANCELLED') {
      const result = await markPaymentCallbackOutcome({
        transactionId,
        outcome: gatewayStatus === 'FAILED' ? 'failed' : 'cancelled',
      });
      return { acknowledged: true, status: result.status };
    }
    return { acknowledged: false, reason: 'unsupported_status' };
  } catch (err) {
    if (err instanceof ApiError) {
      return { acknowledged: false, reason: err.message };
    }
    throw err;
  }
}

export async function getMyPaymentStatus(userId) {
  if (!userId) throw badRequest('Authenticated user is required');

  const payment = await Payment.findOne({ user: userId }).sort({ createdAt: -1 }).lean();
  if (!payment) {
    return { status: 'none', verifiedAt: null, subscriptionStatus: 'none' };
  }

  const subscription = await Subscription.findById(payment.subscription).select('status').lean();
  return {
    status: payment.status,
    verifiedAt: payment.verifiedAt || null,
    subscriptionStatus: subscription?.status || 'missing',
  };
}

function reconciliationLockOwner() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

async function claimPaymentForReconciliation(paymentId, now = new Date()) {
  const owner = reconciliationLockOwner();
  const lockedUntil = new Date(now.getTime() + RECONCILIATION_LOCK_MS);
  const payment = await Payment.findOneAndUpdate(
    {
      _id: paymentId,
      status: 'pending',
      $or: [
        { reconciliationLock: null },
        { reconciliationLock: { $exists: false } },
        { reconciliationLock: { $lte: now } },
      ],
    },
    {
      $set: {
        reconciliationLock: lockedUntil,
        reconciliationLockOwner: owner,
        reconciliationAttemptedAt: now,
      },
    },
    { new: true }
  );
  return payment ? { payment, owner } : null;
}

async function releasePaymentReconciliationLock(paymentId, owner) {
  await Payment.updateOne(
    { _id: paymentId, reconciliationLockOwner: owner },
    { $unset: { reconciliationLock: 1 }, $set: { reconciliationLockOwner: '' } }
  );
}

async function auditReconciliation({ actor, payment, subscription, status }) {
  await recordAudit({
    actor,
    action: 'payment.reconciliation',
    targetType: 'Payment',
    targetId: payment._id,
    details: {
      paymentId: payment._id,
      subscriptionId: subscription?._id,
      status,
    },
  });
}

/**
 * Reconcile one pending Payment. A bounded database lease prevents concurrent
 * workers from validating the same Payment. Gateway timeout/unavailability
 * leaves the Payment pending and releases the lease for another attempt.
 */
export async function reconcilePayment({
  paymentId,
  gatewayClient = sslcommerzClient,
  actor = null,
}) {
  const current = await Payment.findById(paymentId);
  if (!current) throw notFound('Payment record not found');
  if (current.status === 'paid') {
    const subscription = await Subscription.findById(current.subscription);
    if (
      subscription?.status === 'active' &&
      sameId(subscription.lastPayment, current._id)
    ) {
      return { paymentId: current._id, status: 'already_settled' };
    }
    if (subscription?.status === 'pending') {
      if (isCheckoutExpired(subscription)) {
        return { paymentId: current._id, status: 'expired_reconciliation' };
      }
      const settlement = await verifyAndSettle({
        transactionId: current.transactionId,
        gatewayClient,
      });
      return {
        paymentId: current._id,
        status: settlement.status,
        subscriptionStatus: settlement.subscription?.status,
      };
    }
    return { paymentId: current._id, status: 'subscription_status_mismatch' };
  }
  if (current.status !== 'pending') {
    return { paymentId: current._id, status: 'not_pending' };
  }

  const claim = await claimPaymentForReconciliation(current._id);
  if (!claim) {
    return { paymentId: current._id, status: 'in_progress' };
  }

  const payment = claim.payment;
  let result;
  try {
    const subscription = await Subscription.findById(payment.subscription).populate('plan');
    if (!subscription) {
      result = { paymentId: payment._id, status: 'missing_subscription' };
    } else if (subscription.status === 'active') {
      result = { paymentId: payment._id, status: 'active_subscription_protected' };
    } else if (subscription.status !== 'pending') {
      result = { paymentId: payment._id, status: 'subscription_not_pending' };
    } else {
      try {
        const settlement = await verifyAndSettle({
          transactionId: payment.transactionId,
          gatewayClient,
        });
        result = {
          paymentId: payment._id,
          status: settlement.status,
          subscriptionStatus: settlement.subscription?.status,
        };
      } catch (err) {
        if (err instanceof ApiError && err.statusCode >= 500) {
          result = { paymentId: payment._id, status: 'unresolved' };
        } else if (err instanceof ApiError && err.statusCode === 400) {
          const latest = await Payment.findById(payment._id);
          result = {
            paymentId: payment._id,
            status: latest?.status === 'failed' ? 'failed' : 'invalid_payment',
          };
        } else {
          throw err;
        }
      }
    }

    await auditReconciliation({
      actor,
      payment,
      subscription: await Subscription.findById(payment.subscription).select('_id').lean(),
      status: result.status,
    });
    return result;
  } finally {
    try {
      await releasePaymentReconciliationLock(payment._id, claim.owner);
    } catch (err) {
      console.error(
        '[payment] Failed to release reconciliation lock:',
        safeErrorDetail(err)
      );
    }
  }
}

/**
 * Reconcile stale pending Payments and Payments linked to expired pending
 * subscriptions. This is a manual, reusable batch for the sandbox demo.
 */
export async function reconcilePendingPayments({
  olderThanMs = DEFAULT_RECONCILIATION_OLDER_THAN_MS,
  limit = DEFAULT_RECONCILIATION_LIMIT,
  gatewayClient = sslcommerzClient,
  actor = null,
} = {}) {
  const ageMs = Number(olderThanMs);
  const batchLimit = Number(limit);
  if (!Number.isFinite(ageMs) || ageMs < 0) {
    throw badRequest('olderThanMs must be a non-negative number');
  }
  if (!Number.isInteger(batchLimit) || batchLimit < 1 || batchLimit > 100) {
    throw badRequest('limit must be an integer between 1 and 100');
  }

  const now = new Date();
  const pendingSubscriptions = await Subscription.find({ status: 'pending' })
    .select('_id')
    .lean();
  const pendingSubscriptionIds = pendingSubscriptions.map((item) => item._id);
  const expiredSubscriptionIds = (
    await Subscription.find({
      status: 'pending',
      createdAt: { $lt: new Date(now.getTime() - CHECKOUT_TTL_MS) },
    })
      .select('_id')
      .lean()
  ).map((item) => item._id);

  const candidates = await Payment.find({
    status: { $in: ['pending', 'paid'] },
    $and: [
      {
        $or: [
          { status: 'pending', createdAt: { $lt: new Date(now.getTime() - ageMs) } },
          { status: 'pending', subscription: { $in: expiredSubscriptionIds } },
          { status: 'paid', subscription: { $in: pendingSubscriptionIds } },
        ],
      },
      {
        $or: [
          { reconciliationLock: null },
          { reconciliationLock: { $exists: false } },
          { reconciliationLock: { $lte: now } },
        ],
      },
    ],
  })
    .sort({ createdAt: 1 })
    .limit(batchLimit)
    .select('_id')
    .lean();

  const results = [];
  for (const candidate of candidates) {
    results.push(
      await reconcilePayment({
        paymentId: candidate._id,
        gatewayClient,
        actor,
      })
    );
  }

  return {
    examined: candidates.length,
    settled: results.filter((item) => item.status === 'paid').length,
    expired: results.filter((item) => item.status === 'expired_reconciliation').length,
    failed: results.filter((item) => item.status === 'failed').length,
    unresolved: results.filter((item) => item.status === 'unresolved').length,
    protected: results.filter((item) => item.status === 'active_subscription_protected').length,
    results,
  };
}

/**
 * Look up a payment by transaction ID or validation ID (for callbacks/reconciliation).
 */
export async function getPaymentByReference(reference) {
  const value = String(reference || '').trim();
  if (!value) throw badRequest('Payment reference is required');
  const payment = await Payment.findOne({
    $or: [{ transactionId: value }, { validationId: value }, { providerTransactionId: value }],
  });
  if (!payment) throw notFound('Payment not found');
  return payment;
}

/**
 * Build frontend redirect URLs for the gateway callbacks.
 */
export function getCheckoutRedirectUrls() {
  return {
    success: buildRedirectUrl('/payment/success'),
    fail: buildRedirectUrl('/payment/fail'),
    cancel: buildRedirectUrl('/payment/cancel'),
  };
}

