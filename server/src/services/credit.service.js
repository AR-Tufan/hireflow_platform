import User from '../models/User.js';
import Subscription from '../models/Subscription.js';
import CreditTransaction from '../models/CreditTransaction.js';
import { CHECKOUT_TTL_MS } from '../config/subscription.js';
import { getPagination, buildMeta } from '../utils/query.js';
import { badRequest, forbidden, conflict } from '../utils/apiError.js';
import { recordAudit } from './audit.service.js';
import { safeErrorDetail } from '../utils/logSanitize.js';
import {
  supportsTransactions,
  withDbTransaction,
  TransactionsUnavailableError,
  warnCompensationMode,
} from '../utils/dbTransaction.js';

const MAX_RETAINED_REFERENCES = 500;
const RECONCILE_GRACE_MS = 60 * 1000;
const RECONCILE_LOCK_MS = 5 * 60 * 1000;

function assertPositiveInteger(amount, label = 'amount') {
  const value = Number(amount);
  if (!Number.isInteger(value) || value <= 0) {
    throw badRequest(`${label} must be a positive integer`);
  }
  return value;
}

function assertReference(referenceId, label = 'referenceId') {
  if (typeof referenceId !== 'string' || !referenceId.trim()) {
    throw badRequest(`A unique ${label} is required`);
  }
  return referenceId.trim();
}

/** Period keys are scoped to the subscription so a later subscription gets fresh credits. */
export function creditPeriodKeyFor(subscriptionId, periodIndex = 0) {
  return `${subscriptionId}:P${Number(periodIndex)}`;
}

export function nextPeriodIndexForSubscription(subscription) {
  const key = String(subscription?.creditPeriodKey || '');
  const match = key.match(/(?:^|:)P(\d+)$/);
  return match ? Number(match[1]) + 1 : 0;
}

class CompensatableError extends Error {
  constructor(message, compensate) {
    super(message);
    this.compensate = compensate;
  }
}

function idempotencyFilter({ user, type, referenceId }) {
  return { user, type, referenceId, state: { $in: ['pending', 'applied'] } };
}

async function findExisting(payload, session = null) {
  const query = CreditTransaction.findOne(idempotencyFilter(payload));
  if (session) query.session(session);
  return query.lean();
}

function safeAudit(details) {
  if (!details) return;
  return recordAudit(details);
}

/**
 * Execute an idempotent credit intent.
 *
 * Primary path (Atlas / replica set / sharded): ledger insert, balance change
 * and (when applicable) subscription period update all run inside one MongoDB
 * snapshot transaction. The unique active ledger index is the authoritative
 * idempotency guard, never the bounded User.creditState.appliedReferences array.
 *
 * Explicit standalone path: ledger intent is written first with a unique key;
 * the conditional balance update follows, with compensation on failure and
 * reconcileCreditState() for recovery of interrupted intents.
 */
async function runCreditIntent({ payload, apply, formatResult, audit = null, session = null }) {
  const prior = await findExisting(payload, session);
  if (prior) {
    const currentBalance = await getCreditBalance(payload.user, session);
    return formatResult({ existing: prior, currentBalance });
  }

  const commit = async (activeSession) => {
    const [intent] = await CreditTransaction.create([{ ...payload, state: 'pending' }], {
      session: activeSession || undefined,
    });
    const outcome = await apply(activeSession);
    const transaction = await CreditTransaction.findByIdAndUpdate(
      intent._id,
      { $set: { state: 'applied', amount: outcome.amount, balanceAfter: outcome.balance } },
      { new: true, session: activeSession || undefined }
    );
    return { outcome, transaction };
  };

  const onDuplicate = async () => {
    const winner = await findExisting(payload, session);
    if (winner) {
      const currentBalance = await getCreditBalance(payload.user, session);
      return formatResult({ existing: winner, currentBalance });
    }
    throw conflict('Unable to resolve duplicate credit operation safely');
  };

  const auditPayload = (result) => (typeof audit === 'function' ? audit(result.outcome) : audit);

  try {
    if (session) {
      const result = await commit(session);
      safeAudit(auditPayload(result));
      return formatResult(result);
    }
    if (await supportsTransactions()) {
      let result;
      try {
        result = await withDbTransaction(commit);
      } catch (err) {
        if (err instanceof TransactionsUnavailableError) {
          return runCompensatedIntent({ payload, apply, formatResult, audit });
        }
        if (err?.code === 11000) return onDuplicate();
        throw err;
      }
      safeAudit(auditPayload(result));
      return formatResult(result);
    }
    return runCompensatedIntent({ payload, apply, formatResult, audit });
  } catch (err) {
    if (err?.code === 11000) return onDuplicate();
    throw err;
  }
}

async function runCompensatedIntent({ payload, apply, formatResult, audit }) {
  warnCompensationMode();
  let intent;
  try {
    intent = await CreditTransaction.create({ ...payload, state: 'pending' });
  } catch (err) {
    if (err?.code === 11000) {
      const winner = await findExisting(payload);
      if (winner) return formatResult({ existing: winner, currentBalance: await getCreditBalance(payload.user) });
    }
    throw err;
  }

  let result;
  let outcome;
  try {
    outcome = await apply(null);
    // Finalization failure must also trigger compensation so a debited/credited
    // balance can never be left paired with an uncommitted intent.
    const transaction = await CreditTransaction.findByIdAndUpdate(
      intent._id,
      { $set: { state: 'applied', amount: outcome.amount, balanceAfter: outcome.balance } },
      { new: true }
    );
    if (!transaction) throw conflict('Credit ledger intent disappeared before commit');
    result = { outcome, transaction };
  } catch (err) {
    const compensate = typeof err?.compensate === 'function' ? err.compensate : outcome?.compensate;
    let compensationComplete = typeof compensate !== 'function';
    if (typeof compensate === 'function') {
      try {
        await compensate();
        compensationComplete = true;
      } catch (compErr) {
        console.error('[credits] Compensation failed:', safeErrorDetail(compErr));
      }
    }
    if (compensationComplete) {
      await CreditTransaction.updateOne(
        { _id: intent._id },
        { $set: { state: 'void', voidReason: safeErrorDetail(err) } }
      ).catch((voidErr) => {
        console.error('[credits] Failed to void credit intent:', safeErrorDetail(voidErr));
      });
    } else {
      console.error('[credits] Credit intent left pending for reconciliation:', intent._id.toString());
    }
    throw err;
  }

  safeAudit(typeof audit === 'function' ? audit(result.outcome) : audit);
  return formatResult(result);
}

/**
 * Allocate a plan's monthly AI credits. Period keys are subscription-scoped,
 * and the ledger's unique reference index prevents duplicate allocation.
 */
export async function allocateCreditsForPeriod({
  user,
  subscription,
  periodIndex = 0,
  referenceId,
  actor = null,
  session = null,
}) {
  const subDoc = subscription?.planSnapshot?.aiCredits !== undefined || subscription?.plan?.aiCredits !== undefined
    ? subscription
    : await Subscription.findById(subscription?._id || subscription).populate('plan');
  const subscriptionId = subDoc?._id || subscription?._id || subscription;
  const amount = Number(subDoc?.planSnapshot?.aiCredits ?? subDoc?.plan?.aiCredits ?? 0);
  if (!Number.isInteger(amount) || amount < 0) {
    throw badRequest('Plan AI credits are invalid');
  }
  if (amount === 0) {
    return { allocated: false, balance: await getCreditBalance(user, session), transaction: null };
  }

  const periodKey = creditPeriodKeyFor(subscriptionId, periodIndex);
  const userId = subDoc?.user || user;
  const ref = assertReference(referenceId || `allocate:${periodKey}`);

  const payload = {
    user: userId,
    type: 'credit',
    amount,
    balanceAfter: 0,
    description: `Monthly AI credits for billing period ${periodKey}`,
    subscription: subscriptionId || null,
    periodKey,
    referenceId: ref,
    createdBy: actor || null,
  };

  const subscriptionPeriodFailure = (cause) =>
    new CompensatableError(
      `Unable to update subscription credit period: ${String(cause?.message || 'update failed').slice(0, 180)}`,
      async () => {
        await User.updateOne(
          { _id: userId, 'creditState.appliedReferences': ref },
          {
            $inc: { aiCredits: -amount },
            $pull: { 'creditState.allocatedPeriods': periodKey, 'creditState.appliedReferences': ref },
          }
        );
      }
    );

  const apply = async (activeSession) => {
    const opts = activeSession ? { session: activeSession } : {};
    const updatedUser = await User.findOneAndUpdate(
      {
        _id: userId,
        'creditState.allocatedPeriods': { $ne: periodKey },
        'creditState.appliedReferences': { $ne: ref },
      },
      {
        $inc: { aiCredits: amount },
        $addToSet: { 'creditState.allocatedPeriods': periodKey },
        $push: { 'creditState.appliedReferences': { $each: [ref], $slice: -MAX_RETAINED_REFERENCES } },
      },
      { new: true, ...opts }
    ).select('aiCredits');
    if (!updatedUser) throw conflict('Unable to allocate credits safely');

    let updatedSub;
    try {
      updatedSub = await Subscription.updateOne(
        { _id: subscriptionId, creditPeriodKey: { $ne: periodKey } },
        { $set: { creditPeriodKey: periodKey }, $inc: { creditsAllocated: amount } },
        opts
      );
    } catch (err) {
      throw subscriptionPeriodFailure(err);
    }
    if (!updatedSub.matchedCount) {
      throw subscriptionPeriodFailure('credit period already recorded');
    }
    return {
      amount,
      balance: updatedUser.aiCredits,
      compensate: async () => {
        await Subscription.updateOne(
          { _id: subscriptionId, creditPeriodKey: periodKey },
          { $unset: { creditPeriodKey: 1 }, $inc: { creditsAllocated: -amount } }
        );
        await User.updateOne(
          { _id: userId, 'creditState.appliedReferences': ref },
          {
            $inc: { aiCredits: -amount },
            $pull: { 'creditState.allocatedPeriods': periodKey, 'creditState.appliedReferences': ref },
          }
        );
      },
    };
  };

  return runCreditIntent({
    payload,
    apply,
    session,
    formatResult: ({ outcome, transaction, existing, currentBalance }) =>
      outcome
        ? { allocated: true, balance: outcome.balance, transaction }
        : { allocated: false, balance: currentBalance, transaction: existing },
    audit: (outcome) => ({
      actor,
      action: 'credits.allocated',
      targetType: 'User',
      targetId: userId,
      details: { amount: outcome.amount, balanceAfter: outcome.balance, periodKey, subscriptionId },
    }),
  });
}

/**
 * Deduct credits only after a premium AI operation succeeds. Ledger uniqueness
 * is authoritative, so retries can never decrement the balance twice — even
 * after more than MAX_RETAINED_REFERENCES later operations.
 */
export async function debitCredits({
  user,
  amount,
  feature,
  referenceId,
  subscription = null,
  description = '',
}) {
  const cost = assertPositiveInteger(amount, 'Credit cost');
  const ref = assertReference(referenceId, 'referenceId for credit deduction');

  return runCreditIntent({
    payload: {
      user,
      type: 'debit',
      amount: cost,
      balanceAfter: 0,
      feature: String(feature || ''),
      description: description || `AI credit usage: ${feature || 'premium feature'}`,
      subscription: subscription || null,
      referenceId: ref,
    },
    apply: async (session) => {
      const updatedUser = await User.findOneAndUpdate(
        {
          _id: user,
          aiCredits: { $gte: cost },
          'creditState.appliedReferences': { $ne: ref },
        },
        {
          $inc: { aiCredits: -cost },
          $push: { 'creditState.appliedReferences': { $each: [ref], $slice: -MAX_RETAINED_REFERENCES } },
        },
        { new: true, session: session || undefined }
      ).select('aiCredits');
      if (!updatedUser) throw forbidden('Insufficient AI credits for this operation');
      return {
        amount: cost,
        balance: updatedUser.aiCredits,
        compensate: () => User.updateOne(
          { _id: user, 'creditState.appliedReferences': ref },
          { $inc: { aiCredits: cost }, $pull: { 'creditState.appliedReferences': ref } }
        ),
      };
    },
    formatResult: ({ outcome, transaction, existing, currentBalance }) =>
      outcome
        ? { deducted: true, balance: outcome.balance, transaction }
        : { deducted: false, balance: currentBalance, transaction: existing },
  });
}

/** Refund an existing debit transaction; no debit means no refund. */
export async function refundCredits({
  user,
  amount,
  feature,
  referenceId,
  subscription = null,
  description = '',
}) {
  const cost = assertPositiveInteger(amount, 'Refund amount');
  const debitRef = assertReference(referenceId, 'debit referenceId for credit refund');

  const debit = await CreditTransaction.findOne({
    user,
    type: 'debit',
    referenceId: debitRef,
    state: 'applied',
  }).lean();
  if (!debit) throw badRequest('Refund requires an existing applied debit transaction');
  if (cost > debit.amount) throw badRequest('Refund amount exceeds the original debit');

  const refundRef = `refund:${debitRef}`;
  return runCreditIntent({
    payload: {
      user,
      type: 'refund',
      amount: cost,
      balanceAfter: 0,
      feature: String(feature || ''),
      description: description || `Refund for failed AI operation: ${feature || 'premium feature'}`,
      subscription: subscription || debit.subscription || null,
      referenceId: refundRef,
      refundOf: debitRef,
    },
    apply: async (session) => {
      const updatedUser = await User.findOneAndUpdate(
        { _id: user, 'creditState.appliedReferences': { $ne: refundRef } },
        {
          $inc: { aiCredits: cost },
          $push: { 'creditState.appliedReferences': { $each: [refundRef], $slice: -MAX_RETAINED_REFERENCES } },
        },
        { new: true, session: session || undefined }
      ).select('aiCredits');
      if (!updatedUser) throw conflict('Unable to refund credits safely');
      return {
        amount: cost,
        balance: updatedUser.aiCredits,
        compensate: () => User.updateOne(
          { _id: user, 'creditState.appliedReferences': refundRef },
          { $inc: { aiCredits: -cost }, $pull: { 'creditState.appliedReferences': refundRef } }
        ),
      };
    },
    formatResult: ({ outcome, transaction, existing, currentBalance }) =>
      outcome
        ? { refunded: true, balance: outcome.balance, transaction }
        : { refunded: false, balance: currentBalance, transaction: existing },
  });
}

/**
 * Forfeit unused credits when the last subscription ends, atomically and once.
 * A fresh pending checkout or any active subscription protects the balance.
 */
export async function expireUnusedCredits({
  user,
  referenceId,
  subscriptionId = null,
  actor = null,
  session = null,
  excludeSubscriptionId = null,
}) {
  const ref = assertReference(referenceId || `expiry:${user}`, 'expiry referenceId');
  const now = new Date();
  const openFilter = {
    user,
    $or: [
      { status: 'active', endDate: { $gt: now } },
      { status: 'active', endDate: null },
      { status: 'pending', createdAt: { $gte: new Date(now.getTime() - CHECKOUT_TTL_MS) } },
    ],
  };
  if (excludeSubscriptionId) openFilter._id = { $ne: excludeSubscriptionId };

  const open = await Subscription.findOne(openFilter)
    .select('_id')
    .session(session || undefined)
    .lean();
  if (open) return { expired: false, balance: await getCreditBalance(user, session) };

  return runCreditIntent({
    payload: {
      user,
      type: 'expiry',
      amount: 1, // replaced with the exact forfeited balance when applied
      balanceAfter: 0,
      description: 'Unused AI credits expired with subscription',
      subscription: subscriptionId || null,
      referenceId: ref,
      createdBy: actor || null,
    },
    apply: async (activeSession) => {
      const previous = await User.findOneAndUpdate(
        {
          _id: user,
          aiCredits: { $gt: 0 },
          'creditState.appliedReferences': { $ne: ref },
        },
        {
          $set: { aiCredits: 0 },
          $push: { 'creditState.appliedReferences': { $each: [ref], $slice: -MAX_RETAINED_REFERENCES } },
        },
        { new: false, session: activeSession || undefined }
      ).select('aiCredits');
      if (!previous) throw conflict('No credits are available to expire');
      return {
        amount: Number(previous.aiCredits),
        balance: 0,
        compensate: () => User.updateOne(
          { _id: user, aiCredits: { $gte: 0 }, 'creditState.appliedReferences': ref },
          { $inc: { aiCredits: Number(previous.aiCredits) }, $pull: { 'creditState.appliedReferences': ref } }
        ),
      };
    },
    session,
    formatResult: ({ outcome, transaction, existing, currentBalance }) =>
      outcome
        ? { expired: true, balance: 0, transaction }
        : { expired: false, balance: currentBalance, transaction: existing },
    audit: (outcome) => ({
      actor,
      action: 'credits.expired',
      targetType: 'User',
      targetId: user,
      details: { amount: outcome.amount },
    }),
  });
}

export async function getCreditBalance(user, session = null) {
  const query = User.findById(user).select('aiCredits');
  if (session) query.session(session);
  const doc = await query.lean();
  return Number(doc?.aiCredits || 0);
}

export async function getCreditSummary(user) {
  const [balance, aggregates] = await Promise.all([
    getCreditBalance(user),
    CreditTransaction.aggregate([
      { $match: { user: typeof user === 'object' && user._id ? user._id : user, state: 'applied' } },
      { $group: { _id: '$type', total: { $sum: '$amount' }, count: { $sum: 1 } } },
    ]),
  ]);
  const byType = Object.fromEntries(aggregates.map((row) => [row._id, row]));
  return {
    balance,
    totalAllocated: byType.credit?.total || 0,
    totalDebited: byType.debit?.total || 0,
    totalRefunded: byType.refund?.total || 0,
    totalTransactions: aggregates.reduce((sum, row) => sum + row.count, 0),
  };
}

export async function listCreditTransactions({ user, page = 1, limit = 10, type } = {}) {
  const { page: p, limit: l, skip } = getPagination({ page, limit });
  const filter = { user, state: 'applied' };
  if (type) {
    if (!['credit', 'debit', 'refund', 'expiry'].includes(type)) throw badRequest('Invalid credit transaction type');
    filter.type = type;
  }
  const [items, total] = await Promise.all([
    CreditTransaction.find(filter).sort({ createdAt: -1 }).skip(skip).limit(l).lean(),
    CreditTransaction.countDocuments(filter),
  ]);
  return { items, meta: buildMeta(total, p, l) };
}

/** Atomically claim one pending intent so concurrent reconciliation workers cannot both apply it. */
async function claimPendingIntent(intentId, now) {
  return CreditTransaction.findOneAndUpdate(
    {
      _id: intentId,
      state: 'pending',
      $or: [{ reconcileLock: null }, { reconcileLock: { $lte: now } }],
    },
    { $set: { reconcileLock: new Date(now.getTime() + RECONCILE_LOCK_MS) } },
    { new: true }
  ).lean();
}

async function releaseIntentLock(intentId) {
  await CreditTransaction.updateOne({ _id: intentId }, { $unset: { reconcileLock: 1 } });
}

/** Only the worker that flips pending -> applied/void may count or clean up. */
async function finalizeIntent(intentId, set) {
  const result = await CreditTransaction.updateOne(
    { _id: intentId, state: 'pending' },
    { $set: set, $unset: { reconcileLock: 1 } }
  );
  return result.modifiedCount === 1;
}

/**
 * Recover interrupted standalone credit intents. A pending intent whose balance
 * change already happened (tracked in creditState.appliedReferences) is marked
 * applied; otherwise the conditional balance change is retried or the intent is
 * voided if it can no longer be applied safely.
 *
 * Concurrency safety: each intent is claimed with a bounded lease, every balance
 * update requires 'creditState.appliedReferences' not to contain the intent's
 * referenceId, and intent finalization is counted only when modifiedCount === 1.
 */
export async function reconcileCreditState({ olderThanMs = RECONCILE_GRACE_MS } = {}) {
  const cutoff = new Date(Date.now() - olderThanMs);
  const pending = await CreditTransaction.find({ state: 'pending', updatedAt: { $lte: cutoff } }).lean();
  let reconciled = 0;
  let voided = 0;

  for (const candidate of pending) {
    const now = new Date();
    const claimed = await claimPendingIntent(candidate._id, now);
    if (!claimed) continue;
    const intent = claimed;

    let userDoc;
    try {
      userDoc = await User.findById(intent.user).select('aiCredits creditState').lean();
    } catch (err) {
      console.error('[credits] Reconciliation failed for intent:', intent._id.toString(), safeErrorDetail(err));
      await releaseIntentLock(intent._id);
      continue;
    }
    if (!userDoc) {
      await releaseIntentLock(intent._id);
      continue;
    }

    const alreadyApplied = userDoc.creditState?.appliedReferences?.includes(intent.referenceId);
    if (alreadyApplied) {
      let subReady = true;
      if (intent.type === 'credit' && intent.subscription) {
        const periodKey = intent.periodKey || intent.referenceId;
        const updated = await Subscription.updateOne(
          { _id: intent.subscription, creditPeriodKey: { $ne: periodKey } },
          { $set: { creditPeriodKey: periodKey }, $inc: { creditsAllocated: intent.amount } }
        );
        if (!updated.matchedCount) {
          const current = await Subscription.findById(intent.subscription).select('creditPeriodKey').lean();
          if (current?.creditPeriodKey !== periodKey) subReady = false;
        }
      }
      if (!subReady) {
        await releaseIntentLock(intent._id);
        continue;
      }
      const finalized = await finalizeIntent(intent._id, {
        state: 'applied',
        balanceAfter: Number(userDoc.aiCredits || 0),
      });
      if (!finalized) continue;
      await User.updateOne({ _id: intent.user }, { $pull: { 'creditState.appliedReferences': intent.referenceId } });
      reconciled += 1;
      continue;
    }

    let applied = false;
    let appliedBalance = 0;
    let appliedAmount = intent.amount;
    try {
      if (intent.type === 'debit') {
        const updated = await User.findOneAndUpdate(
          {
            _id: intent.user,
            aiCredits: { $gte: intent.amount },
            'creditState.appliedReferences': { $ne: intent.referenceId },
          },
          { $inc: { aiCredits: -intent.amount }, $push: { 'creditState.appliedReferences': intent.referenceId } },
          { new: true }
        ).select('aiCredits');
        applied = Boolean(updated);
        appliedBalance = updated?.aiCredits;
      } else if (intent.type === 'refund') {
        const updated = await User.findOneAndUpdate(
          { _id: intent.user, 'creditState.appliedReferences': { $ne: intent.referenceId } },
          { $inc: { aiCredits: intent.amount }, $push: { 'creditState.appliedReferences': intent.referenceId } },
          { new: true }
        ).select('aiCredits');
        applied = Boolean(updated);
        appliedBalance = updated?.aiCredits;
      } else if (intent.type === 'credit') {
        const periodKey = intent.periodKey || intent.referenceId;
        const updated = await User.findOneAndUpdate(
          {
            _id: intent.user,
            'creditState.allocatedPeriods': { $ne: periodKey },
            'creditState.appliedReferences': { $ne: intent.referenceId },
          },
          {
            $inc: { aiCredits: intent.amount },
            $addToSet: { 'creditState.allocatedPeriods': periodKey },
            $push: { 'creditState.appliedReferences': intent.referenceId },
          },
          { new: true }
        ).select('aiCredits');
        applied = Boolean(updated);
        appliedBalance = updated?.aiCredits;
        if (applied && intent.subscription) {
          const subUpdate = await Subscription.updateOne(
            { _id: intent.subscription, creditPeriodKey: { $ne: periodKey } },
            { $set: { creditPeriodKey: periodKey }, $inc: { creditsAllocated: intent.amount } }
          );
          if (!subUpdate.matchedCount) {
            const current = await Subscription.findById(intent.subscription).select('creditPeriodKey').lean();
            if (current?.creditPeriodKey !== periodKey) {
              throw new Error('Subscription allocation marker could not be reconciled');
            }
          }
        }
      } else if (intent.type === 'expiry') {
        const previous = await User.findOneAndUpdate(
          {
            _id: intent.user,
            aiCredits: { $gt: 0 },
            'creditState.appliedReferences': { $ne: intent.referenceId },
          },
          { $set: { aiCredits: 0 }, $push: { 'creditState.appliedReferences': intent.referenceId } },
          { new: false }
        ).select('aiCredits');
        applied = Boolean(previous);
        appliedAmount = Number(previous?.aiCredits || 0);
        appliedBalance = 0;
      }
    } catch (err) {
      console.error('[credits] Reconciliation failed for intent:', intent._id.toString(), safeErrorDetail(err));
      // Keep transient or partially applied work pending. A later reconciliation
      // can use the user reference and subscription period markers to finish it.
      await releaseIntentLock(intent._id);
      continue;
    }

    if (applied) {
      const set = intent.type === 'expiry'
        ? { state: 'applied', amount: appliedAmount, balanceAfter: 0 }
        : { state: 'applied', balanceAfter: appliedBalance };
      const finalized = await finalizeIntent(intent._id, set);
      if (!finalized) continue;
      await User.updateOne({ _id: intent.user }, { $pull: { 'creditState.appliedReferences': intent.referenceId } });
      reconciled += 1;
    } else {
      // An external writer may have applied the reference after our user read.
      const fresh = await User.findById(intent.user).select('creditState').lean();
      if (fresh?.creditState?.appliedReferences?.includes(intent.referenceId)) {
        await releaseIntentLock(intent._id);
        continue;
      }
      if (await finalizeIntent(intent._id, { state: 'void', voidReason: 'reconciliation_unapplicable' })) {
        voided += 1;
      }
    }
  }

  return { reconciled, voided };
}
