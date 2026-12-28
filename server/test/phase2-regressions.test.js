import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;
let User;
let SubscriptionPlan;
let Subscription;
let Payment;
let CreditTransaction;
let AuditLog;
let planService;
let subscriptionService;
let creditService;
let auditService;
let accessService;
let premiumMiddleware;
let rateLimitMiddleware;
let config;
let seedModule;
let errorHandler;
let protect;
let dbTransaction;

let employerPlan;
let seekerPlan;
let admin;
let userCounter = 0;

const auth = (token) => `Bearer ${token}`;

async function makeUser(role = 'employer') {
  userCounter += 1;
  return User.create({
    name: `Regression ${role} ${userCounter}`,
    email: `reg-${userCounter}@test.com`,
    password: 'password123',
    role,
    verificationStatus: 'verified',
  });
}

async function makePendingPayment({ user, subscription, plan, overrides = {} }) {
  return Payment.create({
    user: user._id,
    subscription: subscription._id,
    transactionId: `TXN-${subscription._id}-${userCounter}-${Date.now()}-${Math.random()}`,
    planSnapshot: {
      planId: plan._id,
      name: plan.name,
      slug: plan.slug,
      price: plan.price,
      currency: plan.currency,
    },
    amount: plan.price,
    currency: plan.currency,
    status: 'paid',
    providerTransactionId: `PROV-${subscription._id}-${Math.random()}`,
    validationId: `VAL-${subscription._id}-${Math.random()}`,
    verifiedAt: new Date(),
    ...overrides,
  });
}

async function withPatchedMethod(target, key, replacement, fn) {
  const original = target[key];
  target[key] = function (...args) {
    return replacement.call(this, original, ...args);
  };
  try {
    return await fn();
  } finally {
    target[key] = original;
  }
}

async function withSilencedErrors(fn) {
  const original = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = original;
  }
}

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGO_URI = mongod.getUri();
  process.env.JWT_SECRET = 'test-secret';
  process.env.NODE_ENV = 'test';

  await mongoose.connect(process.env.MONGO_URI);
  const modules = await Promise.all([
    import('../src/models/User.js'),
    import('../src/models/SubscriptionPlan.js'),
    import('../src/models/Subscription.js'),
    import('../src/models/Payment.js'),
    import('../src/models/CreditTransaction.js'),
    import('../src/models/AuditLog.js'),
    import('../src/services/plan.service.js'),
    import('../src/services/subscription.service.js'),
    import('../src/services/credit.service.js'),
    import('../src/services/audit.service.js'),
    import('../src/services/accessControl.service.js'),
    import('../src/middleware/premium.js'),
    import('../src/middleware/rateLimit.js'),
    import('../src/middleware/auth.js'),
    import('../src/middleware/error.js'),
    import('../src/config/subscription.js'),
    import('../src/utils/dbTransaction.js'),
    import('../src/scripts/seed.js'),
  ]);
  User = modules[0].default;
  SubscriptionPlan = modules[1].default;
  Subscription = modules[2].default;
  Payment = modules[3].default;
  CreditTransaction = modules[4].default;
  AuditLog = modules[5].default;
  planService = modules[6];
  subscriptionService = modules[7];
  creditService = modules[8];
  auditService = modules[9];
  accessService = modules[10];
  premiumMiddleware = modules[11];
  rateLimitMiddleware = modules[12];
  ({ protect } = modules[13]);
  ({ errorHandler } = modules[14]);
  config = modules[15];
  dbTransaction = modules[16];
  seedModule = modules[17];

  await planService.ensureDefaultPlans();
  employerPlan = await planService.getPlanBySlug('employer-pro', 'employer');
  seekerPlan = await planService.getPlanBySlug('seeker-pro', 'seeker');
  admin = await makeUser('admin');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('F1 / F6 — Payment and CreditTransaction indexes', () => {
  it('creates multiple pending Payments without provider identifiers and enforces unique strings', async () => {
    const user = await makeUser();
    const payments = [];
    for (let i = 0; i < 3; i += 1) {
      const owner = i === 0 ? user : await makeUser();
      const sub = await Subscription.create({
        user: owner._id,
        plan: employerPlan._id,
        userRole: 'employer',
        status: 'pending',
        planSnapshot: { planId: employerPlan._id, price: employerPlan.price, currency: 'BDT' },
      });
      payments.push(
        await Payment.create({
          user: owner._id,
          subscription: sub._id,
          transactionId: `TXN-multi-${sub._id}`,
          amount: employerPlan.price,
          currency: 'BDT',
          status: 'pending',
        })
      );
    }
    assert.equal(payments.length, 3);
    assert.ok(payments.every((p) => p.providerTransactionId === undefined && p.validationId === undefined));

    const indexes = await Payment.collection.indexes();
    const providerIndex = indexes.find((i) => i.name === 'uniq_payment_provider_transaction');
    const validationIndex = indexes.find((i) => i.name === 'uniq_payment_validation');
    assert.equal(providerIndex.unique, true);
    assert.equal(providerIndex.sparse, undefined);
    assert.deepEqual(providerIndex.partialFilterExpression, { providerTransactionId: { $type: 'string', $gt: '' } });
    assert.deepEqual(validationIndex.partialFilterExpression, { validationId: { $type: 'string', $gt: '' } });

    const emptyProvider = await Payment.create({
      user: payments[0].user,
      subscription: payments[0].subscription,
      transactionId: 'TXN-empty-provider',
      amount: employerPlan.price,
      currency: 'BDT',
      providerTransactionId: '   ',
    }).catch((err) => err);
    assert.ok(emptyProvider instanceof Error);
    const emptyValidation = await Payment.create({
      user: payments[0].user,
      subscription: payments[0].subscription,
      transactionId: 'TXN-empty-validation',
      amount: employerPlan.price,
      currency: 'BDT',
      validationId: '',
    }).catch((err) => err);
    assert.ok(emptyValidation instanceof Error);

    const firstWithProvider = await Payment.create({
      user: payments[0].user,
      subscription: payments[0].subscription,
      transactionId: 'TXN-first-provider',
      amount: employerPlan.price,
      currency: 'BDT',
      providerTransactionId: 'PROV-duplicate',
    });
    assert.equal(firstWithProvider.providerTransactionId, 'PROV-duplicate');

    await assert.rejects(
      () =>
        Payment.create({
          user: user._id,
          subscription: payments[0].subscription,
          transactionId: 'TXN-dup-provider',
          amount: 100,
          currency: 'BDT',
          providerTransactionId: 'PROV-duplicate',
        }),
      (err) => err.code === 11000
    );
  });

  it('requires referenceId and rejects duplicate active references', async () => {
    const user = await makeUser();
    await assert.rejects(
      () => CreditTransaction.create({ user: user._id, type: 'debit', amount: 1, balanceAfter: 0 }),
      /referenceId/
    );
    await assert.rejects(
      () => creditService.debitCredits({ user: user._id, amount: 1, feature: 'x' }),
      /referenceId/
    );
    await assert.rejects(
      () => creditService.debitCredits({ user: user._id, amount: 1, feature: 'x', referenceId: '   ' }),
      /referenceId/
    );
    await assert.rejects(
      () => CreditTransaction.create({ user: user._id, type: 'debit', amount: 1, balanceAfter: 0, referenceId: '   ' }),
      /referenceId/
    );
    await assert.rejects(
      () => CreditTransaction.create({ user: user._id, type: 'refund', amount: 1, balanceAfter: 0, referenceId: 'refund-ref', refundOf: '' }),
      /refundOf/
    );

    await User.updateOne({ _id: user._id }, { $set: { aiCredits: 5 } });
    const first = await creditService.debitCredits({ user: user._id, amount: 1, feature: 'x', referenceId: 'ref-unique-1' });
    assert.equal(first.deducted, true);
    await assert.rejects(
      () =>
        CreditTransaction.create({
          user: user._id,
          type: 'debit',
          amount: 1,
          balanceAfter: 0,
          referenceId: 'ref-unique-1',
        }),
      (err) => err.code === 11000
    );
    assert.equal(await creditService.getCreditBalance(user._id), 4);
  });
});

describe('F2 / F4 — Re-subscription, ledger-first intents and fault injection', () => {
  it('allocates fresh subscription-scoped credits on re-subscription after expiry', async () => {
    const user = await makeUser('seeker');
    const firstSub = await subscriptionService.createPendingSubscription({ user, planId: seekerPlan._id });
    const firstPayment = await makePendingPayment({ user, subscription: firstSub, plan: seekerPlan });
    await subscriptionService.activateSubscription({ subscriptionId: firstSub._id, payment: firstPayment });
    assert.equal(await creditService.getCreditBalance(user._id), seekerPlan.aiCredits);

    await Subscription.updateOne({ _id: firstSub._id }, { $set: { endDate: new Date(Date.now() - 1000) } });
    const expired = await subscriptionService.expireStaleSubscriptions();
    assert.equal(expired.expired, 1);
    assert.equal(await creditService.getCreditBalance(user._id), 0);

    const secondSub = await subscriptionService.createPendingSubscription({ user, planId: seekerPlan._id });
    const secondPayment = await makePendingPayment({ user, subscription: secondSub, plan: seekerPlan });
    const activated = await subscriptionService.activateSubscription({
      subscriptionId: secondSub._id,
      payment: secondPayment,
    });
    assert.equal(activated.status, 'active');
    assert.equal(await creditService.getCreditBalance(user._id), seekerPlan.aiCredits);
    assert.equal(activated.creditPeriodKey, `${secondSub._id}:P0`);
    assert.equal(activated.creditsAllocated, seekerPlan.aiCredits);

    const ledger = await CreditTransaction.find({ user: user._id, type: 'credit', state: 'applied' }).lean();
    assert.equal(ledger.length, 2);
    assert.ok(ledger.some((row) => String(row.subscription) === String(firstSub._id)));
    assert.ok(ledger.some((row) => String(row.subscription) === String(secondSub._id)));
  });

  it('compensates and leaves no applied ledger entry when ledger finalization fails', async () => {
    const user = await makeUser();
    await User.updateOne({ _id: user._id }, { $set: { aiCredits: 10 } });

    let thrown = false;
    await withPatchedMethod(
      CreditTransaction,
      'findByIdAndUpdate',
      async function (original, ...args) {
        if (!thrown && args[1]?.$set?.state === 'applied') {
          thrown = true;
          throw new Error('simulated ledger finalization outage');
        }
        return original.apply(this, args);
      },
      async () => {
        await assert.rejects(
          () => creditService.debitCredits({ user: user._id, amount: 3, feature: 'x', referenceId: 'fault-ledger-1' }),
          /simulated ledger finalization outage/
        );
      }
    );

    assert.equal(await creditService.getCreditBalance(user._id), 10);
    const intent = await CreditTransaction.findOne({ referenceId: 'fault-ledger-1' }).lean();
    assert.equal(intent.state, 'void');
    assert.equal(await CreditTransaction.countDocuments({ user: user._id, state: 'applied' }), 0);

    const retry = await creditService.debitCredits({ user: user._id, amount: 3, feature: 'x', referenceId: 'fault-ledger-1' });
    assert.equal(retry.deducted, true);
    assert.equal(await creditService.getCreditBalance(user._id), 7);
  });

  it('compensates user balance and subscription status when subscription credit-period update fails', async () => {
    const user = await makeUser('seeker');
    const sub = await subscriptionService.createPendingSubscription({ user, planId: seekerPlan._id });
    const payment = await makePendingPayment({ user, subscription: sub, plan: seekerPlan });

    let thrown = false;
    await withPatchedMethod(
      Subscription,
      'updateOne',
      async function (original, ...args) {
        if (!thrown && args[0]?.creditPeriodKey) {
          thrown = true;
          throw new Error('simulated subscription update outage');
        }
        return original.apply(this, args);
      },
      async () => {
        await assert.rejects(
          () => subscriptionService.activateSubscription({ subscriptionId: sub._id, payment }),
          /simulated subscription update outage/
        );
      }
    );

    assert.equal(await creditService.getCreditBalance(user._id), 0);
    assert.equal((await Subscription.findById(sub._id)).status, 'pending');
    assert.equal((await Subscription.findById(sub._id)).creditPeriodKey, '');
    assert.equal(await CreditTransaction.countDocuments({ user: user._id, state: 'applied' }), 0);

    const activated = await subscriptionService.activateSubscription({ subscriptionId: sub._id, payment });
    assert.equal(activated.status, 'active');
    assert.equal(await creditService.getCreditBalance(user._id), seekerPlan.aiCredits);
    assert.equal(activated.creditsAllocated, seekerPlan.aiCredits);
  });

  it('compensates a standalone allocation when ledger finalization fails', async () => {
    const user = await makeUser('seeker');
    const sub = await subscriptionService.createPendingSubscription({ user, planId: seekerPlan._id });
    const payment = await makePendingPayment({ user, subscription: sub, plan: seekerPlan });
    let thrown = false;
    await withPatchedMethod(
      CreditTransaction,
      'findByIdAndUpdate',
      async function (original, ...args) {
        if (!thrown && args[1]?.$set?.state === 'applied') {
          thrown = true;
          throw new Error('simulated allocation ledger finalization outage');
        }
        return original.apply(this, args);
      },
      async () => assert.rejects(
        () => subscriptionService.activateSubscription({ subscriptionId: sub._id, payment }),
        /simulated allocation ledger finalization outage/
      )
    );

    const current = await Subscription.findById(sub._id);
    const intent = await CreditTransaction.findOne({ subscription: sub._id, type: 'credit' }).lean();
    assert.equal(await creditService.getCreditBalance(user._id), 0);
    assert.equal(current.status, 'pending');
    assert.equal(current.creditPeriodKey, '');
    assert.equal(intent.state, 'void');
  });

  it('reconciles an interrupted standalone allocation across user, subscription and ledger', async () => {
    const user = await makeUser('seeker');
    const sub = await subscriptionService.createPendingSubscription({ user, planId: seekerPlan._id });
    const periodKey = `${sub._id}:P0`;
    const referenceId = `allocate:${periodKey}`;
    await CreditTransaction.create({
      user: user._id,
      subscription: sub._id,
      type: 'credit',
      amount: seekerPlan.aiCredits,
      balanceAfter: 0,
      state: 'pending',
      referenceId,
      periodKey,
    });
    await User.updateOne(
      { _id: user._id },
      {
        $inc: { aiCredits: seekerPlan.aiCredits },
        $addToSet: { 'creditState.allocatedPeriods': periodKey },
        $push: { 'creditState.appliedReferences': referenceId },
      }
    );

    const result = await creditService.reconcileCreditState({ olderThanMs: 0 });
    const refreshed = await Subscription.findById(sub._id);
    const ledger = await CreditTransaction.findOne({ referenceId }).lean();
    assert.equal(result.reconciled, 1);
    assert.equal(refreshed.creditPeriodKey, periodKey);
    assert.equal(refreshed.creditsAllocated, seekerPlan.aiCredits);
    assert.equal(ledger.state, 'applied');
    assert.equal(await creditService.getCreditBalance(user._id), seekerPlan.aiCredits);
  });

  it('does not fail business operations when audit logging fails', async () => {
    const user = await makeUser('seeker');
    await withPatchedMethod(
      AuditLog,
      'create',
      async () => {
        throw new Error('simulated audit outage');
      },
      async () => {
        await withSilencedErrors(async () => {
          const sub = await subscriptionService.createPendingSubscription({ user, planId: seekerPlan._id });
          const payment = await makePendingPayment({ user, subscription: sub, plan: seekerPlan });
          const active = await subscriptionService.activateSubscription({ subscriptionId: sub._id, payment });
          assert.equal(active.status, 'active');
          assert.equal(await creditService.getCreditBalance(user._id), seekerPlan.aiCredits);
          const updated = await planService.updatePlan(seekerPlan._id, { price: 299 }, admin._id);
          assert.equal(updated.price, 299);
        });
      }
    );
  });
});

describe('F3 — Idempotency beyond 500 retained references', () => {
  it('does not double-debit or double-refund an old reference after 500+ operations', async () => {
    const user = await makeUser('employer');
    await User.updateOne({ _id: user._id }, { $set: { aiCredits: 600 } });

    const first = await creditService.debitCredits({ user: user._id, amount: 1, feature: 'x', referenceId: 'old-debit' });
    assert.equal(first.deducted, true);
    const refund = await creditService.refundCredits({ user: user._id, amount: 1, feature: 'x', referenceId: 'old-debit' });
    assert.equal(refund.refunded, true);
    const balanceBeforeFlood = await creditService.getCreditBalance(user._id);

    for (let i = 0; i < 505; i += 1) {
      const result = await creditService.debitCredits({
        user: user._id,
        amount: 1,
        feature: 'x',
        referenceId: `flood-debit-${i}`,
      });
      assert.equal(result.deducted, true);
    }
    const expectedBalance = balanceBeforeFlood - 505;
    assert.equal(await creditService.getCreditBalance(user._id), expectedBalance);

    const doc = await User.findById(user._id).select('creditState').lean();
    assert.ok(doc.creditState.appliedReferences.length <= 500);
    assert.ok(!doc.creditState.appliedReferences.includes('old-debit'));

    const replayDebit = await creditService.debitCredits({ user: user._id, amount: 1, feature: 'x', referenceId: 'old-debit' });
    assert.equal(replayDebit.deducted, false);
    assert.equal(replayDebit.balance, expectedBalance);
    assert.equal(replayDebit.transaction._id.toString(), first.transaction._id.toString());

    const replayRefund = await creditService.refundCredits({ user: user._id, amount: 1, feature: 'x', referenceId: 'old-debit' });
    assert.equal(replayRefund.refunded, false);
    assert.equal(replayRefund.balance, expectedBalance);
    assert.equal(replayRefund.transaction._id.toString(), refund.transaction._id.toString());
    assert.equal(await creditService.getCreditBalance(user._id), expectedBalance);
  });
});

describe('F5 / F8 — Cancel/suspend races and credit expiry/refund guards', () => {
  it('forfeits credits when cancellation or suspension races activation', async () => {
    for (const action of ['cancel', 'suspend']) {
      const user = await makeUser('seeker');
      const sub = await subscriptionService.createPendingSubscription({ user, planId: seekerPlan._id });
      const payment = await makePendingPayment({ user, subscription: sub, plan: seekerPlan });

      const outcomes = await Promise.allSettled([
        subscriptionService.activateSubscription({ subscriptionId: sub._id, payment }),
        action === 'cancel'
          ? subscriptionService.cancelSubscription({ user, subscriptionId: sub._id, actor: user })
          : subscriptionService.suspendSubscription({ subscriptionId: sub._id, actor: admin, reason: 'Fraud review' }),
      ]);
      // Cancel/suspend always wins; activation either succeeded before it and
      // had its credits forfeited, or was rejected after the status transition.
      assert.equal(outcomes[1].status, 'fulfilled');
      const finalSub = await Subscription.findById(sub._id);
      assert.equal(finalSub.status, action === 'cancel' ? 'cancelled' : 'suspended');
      assert.equal(await creditService.getCreditBalance(user._id), 0);
    }
  });

  it('protects credits when another active or fresh pending subscription exists', async () => {
    const user = await makeUser('seeker');
    const sub = await subscriptionService.createPendingSubscription({ user, planId: seekerPlan._id });
    const payment = await makePendingPayment({ user, subscription: sub, plan: seekerPlan });
    await subscriptionService.activateSubscription({ subscriptionId: sub._id, payment });
    assert.equal(await creditService.getCreditBalance(user._id), seekerPlan.aiCredits);

    const protectedByActive = await creditService.expireUnusedCredits({
      user: user._id,
      referenceId: 'expire-protected-active',
    });
    assert.equal(protectedByActive.expired, false);
    assert.equal(await creditService.getCreditBalance(user._id), seekerPlan.aiCredits);

    await subscriptionService.cancelSubscription({ user, subscriptionId: sub._id, actor: user });
    const checkout = await subscriptionService.createPendingSubscription({ user, planId: seekerPlan._id });
    await User.updateOne({ _id: user._id }, { $set: { aiCredits: 7 } });
    const protectedByPending = await creditService.expireUnusedCredits({
      user: user._id,
      referenceId: 'expire-protected-pending',
    });
    assert.equal(protectedByPending.expired, false);
    assert.equal(protectedByPending.balance, 7);

    await Subscription.collection.updateOne(
      { _id: checkout._id },
      { $set: { createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } }
    );
    const expiredStale = await creditService.expireUnusedCredits({
      user: user._id,
      referenceId: 'expire-stale-pending',
    });
    assert.equal(expiredStale.expired, true);
    assert.equal(expiredStale.balance, 0);
  });

  it('requires an existing debit and caps refunds at the debited amount', async () => {
    const user = await makeUser();
    await User.updateOne({ _id: user._id }, { $set: { aiCredits: 10 } });
    await assert.rejects(
      () => creditService.refundCredits({ user: user._id, amount: 5, feature: 'x', referenceId: 'no-such-debit' }),
      /existing applied debit/
    );

    const debit = await creditService.debitCredits({ user: user._id, amount: 3, feature: 'x', referenceId: 'refundable-debit' });
    assert.equal(debit.deducted, true);
    await assert.rejects(
      () => creditService.refundCredits({ user: user._id, amount: 4, feature: 'x', referenceId: 'refundable-debit' }),
      /exceeds the original debit/
    );
    const partial = await creditService.refundCredits({ user: user._id, amount: 2, feature: 'x', referenceId: 'refundable-debit' });
    assert.equal(partial.refunded, true);
    assert.equal(partial.balance, 9);
    const duplicate = await creditService.refundCredits({ user: user._id, amount: 1, feature: 'x', referenceId: 'refundable-debit' });
    assert.equal(duplicate.refunded, false);
    assert.equal(duplicate.balance, 9);
  });
});

describe('F7 / F12 — Checkout snapshot, plan safety and TTL', () => {
  it('verifies payment against the checkout snapshot and rejects inactive, role-mismatched or expired checkouts', async () => {
    const user = await makeUser('employer');
    const sub = await subscriptionService.createPendingSubscription({ user, planId: employerPlan._id });
    const originalPrice = employerPlan.price;

    await planService.updatePlan(employerPlan._id, { price: originalPrice + 300 });
    await assert.rejects(
      () => planService.updatePlan(employerPlan._id, { targetRole: 'seeker' }),
      /Cannot change targetRole/
    );

    const editedPlan = await SubscriptionPlan.findById(employerPlan._id);
    const wrongPricePayment = await makePendingPayment({ user, subscription: sub, plan: editedPlan });
    await assert.rejects(
      () => subscriptionService.activateSubscription({ subscriptionId: sub._id, payment: wrongPricePayment }),
      /does not match the checkout/
    );

    await planService.setPlanActive(employerPlan._id, false, admin._id);
    const snapshotPayment = await makePendingPayment({ user, subscription: sub, plan: editedPlan, overrides: { amount: originalPrice } });
    await assert.rejects(
      () => subscriptionService.activateSubscription({ subscriptionId: sub._id, payment: snapshotPayment }),
      /no longer available/
    );

    await planService.setPlanActive(employerPlan._id, true, admin._id);
    const activated = await subscriptionService.activateSubscription({
      subscriptionId: sub._id,
      payment: snapshotPayment,
    });
    assert.equal(activated.status, 'active');
    assert.equal(await creditService.getCreditBalance(user._id), employerPlan.aiCredits);

    // Restore plan price for other tests.
    await planService.updatePlan(employerPlan._id, { price: originalPrice });
  });

  it('enforces checkout TTL during activation and filters features by the user role', async () => {
    const user = await makeUser('seeker');
    const sub = await subscriptionService.createPendingSubscription({ user, planId: seekerPlan._id });
    const payment = await makePendingPayment({ user, subscription: sub, plan: seekerPlan });
    await Subscription.collection.updateOne(
      { _id: sub._id },
      { $set: { createdAt: new Date(Date.now() - (config.CHECKOUT_TTL_MS + 60000)) } }
    );
    await assert.rejects(
      () => subscriptionService.activateSubscription({ subscriptionId: sub._id, payment }),
      /Checkout has expired/
    );
    await subscriptionService.cancelSubscription({ user, subscriptionId: sub._id, actor: user });

    const employerUser = await makeUser('employer');
    const employerSub = await subscriptionService.createPendingSubscription({ user: employerUser, planId: employerPlan._id });
    const employerPayment = await makePendingPayment({ user: employerUser, subscription: employerSub, plan: employerPlan });
    await subscriptionService.activateSubscription({ subscriptionId: employerSub._id, payment: employerPayment });
    // Even if a plan's features contain a seeker-only key, role filtering blocks it.
    await SubscriptionPlan.updateOne(
      { _id: employerPlan._id },
      { $set: { features: [...employerPlan.features, 'ai_cv_review'] } }
    );
    const access = await accessService.resolveAccess(employerUser);
    assert.ok(access.isPremium);
    assert.ok(!access.features.includes('ai_cv_review'));
    assert.ok(!access.premiumFeatures.includes('ai_cv_review'));
    await SubscriptionPlan.updateOne({ _id: employerPlan._id }, { $set: { features: employerPlan.features } });
  });

  it('rejects activation when the account role changed after checkout', async () => {
    const user = await makeUser('seeker');
    const sub = await subscriptionService.createPendingSubscription({ user, planId: seekerPlan._id });
    const payment = await makePendingPayment({ user, subscription: sub, plan: seekerPlan });
    await User.updateOne({ _id: user._id }, { $set: { role: 'employer' } });
    await assert.rejects(
      () => subscriptionService.activateSubscription({ subscriptionId: sub._id, payment }),
      /Account role no longer matches/
    );
    assert.equal((await Subscription.findById(sub._id)).status, 'pending');
  });

  it('validates integer BDT prices, currency and positive AI credit cost overrides', async () => {
    await assert.rejects(
      () => planService.createPlan({ name: 'Bad', slug: 'bad-price', targetRole: 'employer', price: 10.5 }),
      /integer BDT/
    );
    await assert.rejects(
      () => planService.createPlan({ name: 'Bad', slug: 'bad-currency', targetRole: 'employer', price: 10, currency: 'USD' }),
      /currency must be one of: BDT/
    );
    await assert.rejects(
      () => planService.createPlan({ name: 'Bad', slug: 'bad-credits', targetRole: 'employer', price: 10, aiCredits: 1.5 }),
      /aiCredits must be a non-negative integer/
    );
    assert.equal(await planService.ensureDefaultPlans(), 0);

    process.env.AI_CREDIT_COST_ADVANCED_INSIGHTS = '0';
    try {
      assert.throws(() => config.aiCreditCost('advanced_insights'), /positive integer/);
      const guardApp = express();
      guardApp.get('/cost', protect, premiumMiddleware.checkAiCredits('advanced_insights'), (_req, res) =>
        res.json({ ok: true })
      );
      guardApp.use(errorHandler);
      const testUser = await makeUser('employer');
      const token = jwt.sign({ id: testUser._id, role: 'employer' }, process.env.JWT_SECRET);
      await request(guardApp).get('/cost').set('Authorization', auth(token)).expect(400);
    } finally {
      delete process.env.AI_CREDIT_COST_ADVANCED_INSIGHTS;
    }
  });
});

describe('F9 / F10 / F11 / F13 — Rate limiting, audit, seed and admin safeguards', () => {
  it('ignores spoofed forwarded IPs and bounds the in-memory rate limit store', async () => {
    rateLimitMiddleware.resetRateLimitStore();
    const limiter = rateLimitMiddleware.createRateLimiter({ windowMs: 60000, max: 1, prefix: 'spoof-test' });
    const mini = express();
    mini.get('/limited', limiter, (_req, res) => res.json({ ok: true }));

    await request(mini).get('/limited').set('X-Forwarded-For', '1.1.1.1').expect(200);
    await request(mini).get('/limited').set('X-Forwarded-For', '2.2.2.2').expect(429);
    await request(mini).get('/limited').set('X-Forwarded-For', '3.3.3.3').expect(429);
    rateLimitMiddleware.resetRateLimitStore();
  });

  it('sanitizes Date, ObjectId, Buffer, arrays and sensitive values in audit and payment metadata', async () => {
    const objectId = new mongoose.Types.ObjectId();
    const clean = auditService.sanitizeAuditDetails({
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      userId: objectId,
      balanceAfter: Buffer.from('secret-bytes'),
      changedFields: ['price', 'store_password'],
      reason: 'Token sk-abcdefghijklmnopqrstuvwxyz123456 and store_id=merchant42',
      cvText: 'Private CV text',
      metadata: { storePassword: 'abc' },
      nestedArray: [{ amount: 5 }, { apiKey: 'leak' }],
    });
    assert.equal(clean.startDate, '2026-01-01T00:00:00.000Z');
    assert.equal(clean.userId, objectId.toString());
    assert.equal(clean.balanceAfter, undefined);
    assert.deepEqual(clean.changedFields, ['price']);
    assert.equal(clean.cvText, undefined);
    assert.equal(clean.metadata, undefined);
    assert.equal(JSON.stringify(clean).includes('abcdefghijklmnopqrstuvwxyz123456'), false);
    assert.equal(JSON.stringify(clean).includes('merchant42'), false);
    assert.equal(JSON.stringify(clean).includes('secret-bytes'), false);
    assert.equal(clean.nestedArray, undefined);

    const user = await makeUser();
    const sub = await Subscription.create({
      user: user._id,
      plan: employerPlan._id,
      userRole: 'employer',
      status: 'pending',
    });
    const payment = await Payment.create({
      user: user._id,
      subscription: sub._id,
      transactionId: 'TXN-metadata-test',
      amount: 999,
      currency: 'BDT',
      metadata: {
        apiResponseMessage: 'Private CV content must not enter payment metadata',
        store_password: 'super-secret',
        cvText: 'private CV',
        note: 'Password: hunter2',
      },
    });
    const raw = await Payment.collection.findOne({ _id: payment._id });
    assert.deepEqual(raw.metadata || {}, {});
    assert.equal(Object.hasOwn(raw.metadata || {}, 'apiResponseMessage'), false);
    assert.equal(JSON.stringify(raw.metadata || {}).includes('Private CV content'), false);
    assert.equal(raw.metadata?.store_password, undefined);
    assert.equal(raw.metadata?.cvText, undefined);
    assert.equal(JSON.stringify(raw.metadata || {}).includes('hunter2'), false);
    assert.equal(payment.toJSON().metadata, undefined);
  });

  it('refuses destructive seeding against non-local URIs regardless of NODE_ENV', () => {
    const remote = 'mongodb+srv://user:pass@cluster0.example.mongodb.net/hireflow_prod';
    assert.throws(
      () =>
        seedModule.assertDestructiveSeedAllowed({
          mongoUri: remote,
          nodeEnv: 'test',
          allowDestructiveSeed: false,
          confirmDestructiveDb: '',
        }),
      /non-local MongoDB database/
    );
    assert.throws(
      () =>
        seedModule.assertDestructiveSeedAllowed({
          mongoUri: remote,
          nodeEnv: 'production',
          allowDestructiveSeed: true,
          confirmDestructiveDb: 'hireflow_prod',
        }),
      /disabled in production/
    );
    assert.deepEqual(seedModule.parseMongoTarget(remote), {
      host: 'cluster0.example.mongodb.net',
      hosts: ['cluster0.example.mongodb.net'],
      dbName: 'hireflow_prod',
      isLocal: false,
    });
    assert.doesNotThrow(() =>
      seedModule.assertDestructiveSeedAllowed({
        mongoUri: remote,
        nodeEnv: 'development',
        allowDestructiveSeed: true,
        confirmDestructiveDb: 'hireflow_prod',
      })
    );
  });

  it('exempts admins from credit deduction and gates manual activation with reason and waiver', async () => {
    const adminAccess = await accessService.resolveAccess(admin);
    assert.equal(adminAccess.isAdmin, true);
    assert.equal(adminAccess.aiCredits, null);
    assert.equal(accessService.shouldDeductAiCredits(adminAccess), false);

    const guardApp = express();
    guardApp.get('/admin-ai', protect, premiumMiddleware.checkAiCredits('ai_cv_review'), (req, res) =>
      res.json({ ok: true, shouldDeduct: accessService.shouldDeductAiCredits(req.subscriptionAccess) })
    );
    guardApp.use(errorHandler);
    const token = jwt.sign({ id: admin._id, role: 'admin' }, process.env.JWT_SECRET);
    const response = await request(guardApp).get('/admin-ai').set('Authorization', auth(token)).expect(200);
    assert.equal(response.body.shouldDeduct, false);

    const user = await makeUser('seeker');
    const sub = await subscriptionService.createPendingSubscription({ user, planId: seekerPlan._id });
    const payment = await makePendingPayment({ user, subscription: sub, plan: seekerPlan });
    await subscriptionService.activateSubscription({ subscriptionId: sub._id, payment });
    await assert.rejects(
      () => subscriptionService.adminActivateSubscription({ subscriptionId: sub._id, actor: admin, waivePayment: true, reason: 'Test' }),
      /Only suspended, cancelled or expired/
    );
    assert.equal((await Subscription.findById(sub._id)).status, 'active');
    await subscriptionService.suspendSubscription({ subscriptionId: sub._id, actor: admin, reason: 'Review' });
    await assert.rejects(
      () => subscriptionService.adminActivateSubscription({ subscriptionId: sub._id, actor: admin, waivePayment: true, reason: '' }),
      /explicit audit reason/
    );
    await assert.rejects(
      () => subscriptionService.adminActivateSubscription({ subscriptionId: sub._id, actor: admin, waivePayment: false, reason: 'Appeal' }),
      /payment waiver/
    );
    const manual = await subscriptionService.adminActivateSubscription({
      subscriptionId: sub._id,
      actor: admin,
      waivePayment: true,
      reason: 'Appeal approved',
    });
    assert.equal(manual.status, 'active');
    const audit = await AuditLog.findOne({ action: 'subscription.admin_activated', targetId: sub._id }).lean();
    assert.equal(audit.details.reason, 'custom_reason_provided');
    assert.equal(audit.details.waivePayment, true);
  });

  it('repairs active subscriptions with missing endDate and returns accurate expiry counts', async () => {
    const user = await makeUser('seeker');
    const sub = await subscriptionService.createPendingSubscription({ user, planId: seekerPlan._id });
    const payment = await makePendingPayment({ user, subscription: sub, plan: seekerPlan });
    await subscriptionService.activateSubscription({ subscriptionId: sub._id, payment });
    await Subscription.updateOne({ _id: sub._id }, { $unset: { endDate: 1 } });

    await subscriptionService.repairMissingEndDate(user._id);
    const repaired = await Subscription.findById(sub._id);
    assert.ok(repaired.endDate > repaired.startDate);
    assert.equal(repaired.status, 'active');

    await Subscription.updateOne({ _id: sub._id }, { $set: { endDate: new Date(Date.now() - 1000) } });
    const counts = await subscriptionService.expireStaleSubscriptions();
    assert.equal(counts.expired, 1);
    assert.ok(Number.isInteger(counts.abandonedCheckouts));
  });
});

describe('Additional hardening regressions', () => {
  it('rejects empty provider references and excludes empty strings from partial unique indexes', async () => {
    const user = await makeUser();
    const sub = await Subscription.create({
      user: user._id,
      plan: employerPlan._id,
      userRole: 'employer',
      status: 'pending',
    });
    await assert.rejects(
      () =>
        Payment.create({
          user: user._id,
          subscription: sub._id,
          transactionId: 'TXN-empty-provider',
          amount: 999,
          providerTransactionId: '',
        }),
      /providerTransactionId/
    );
    await assert.rejects(
      () =>
        Payment.create({
          user: user._id,
          subscription: sub._id,
          transactionId: 'TXN-empty-validation',
          amount: 999,
          validationId: '   ',
        }),
      /validationId/
    );

    const indexes = await Payment.collection.indexes();
    for (const name of ['uniq_payment_provider_transaction', 'uniq_payment_validation']) {
      const index = indexes.find((i) => i.name === name);
      assert.equal(index.unique, true);
      assert.equal(Object.keys(index.partialFilterExpression).length, 1);
      assert.equal(Object.values(index.partialFilterExpression)[0].$gt, '');
    }

    // Raw collection writes without Mongoose validation must also be accepted
    // for empty strings, since partial indexes exclude them.
    await Payment.collection.insertMany([
      {
        user: user._id,
        subscription: sub._id,
        transactionId: 'TXN-raw-empty-1',
        amount: 999,
        currency: 'BDT',
        status: 'pending',
        providerTransactionId: '',
        validationId: '',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        user: user._id,
        subscription: sub._id,
        transactionId: 'TXN-raw-empty-2',
        amount: 999,
        currency: 'BDT',
        status: 'pending',
        providerTransactionId: '',
        validationId: '',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    assert.equal(await Payment.countDocuments({ transactionId: /TXN-raw-empty/ }), 2);
  });

  it('rejects empty referenceId and refundOf and excludes empty strings from credit indexes', async () => {
    const user = await makeUser();
    await assert.rejects(
      () =>
        CreditTransaction.create({
          user: user._id,
          type: 'debit',
          amount: 1,
          balanceAfter: 0,
          referenceId: '',
        }),
      /referenceId/
    );
    await assert.rejects(
      () =>
        CreditTransaction.create({
          user: user._id,
          type: 'refund',
          amount: 1,
          balanceAfter: 0,
          referenceId: 'valid-ref',
          refundOf: '   ',
        }),
      /refundOf/
    );

    const indexes = await CreditTransaction.collection.indexes();
    const active = indexes.find((i) => i.name === 'uniq_active_credit_reference_per_user_type');
    const refund = indexes.find((i) => i.name === 'uniq_refund_per_debit');
    assert.deepEqual(active.partialFilterExpression.referenceId, { $type: 'string', $gt: '' });
    assert.deepEqual(refund.partialFilterExpression.refundOf, { $type: 'string', $gt: '' });

    await CreditTransaction.collection.insertMany([
      {
        user: user._id,
        type: 'debit',
        amount: 1,
        balanceAfter: 0,
        state: 'applied',
        referenceId: '',
        refundOf: '',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        user: user._id,
        type: 'debit',
        amount: 1,
        balanceAfter: 0,
        state: 'applied',
        referenceId: '',
        refundOf: '',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
  });

  it('serializes fresh subscription state after activation, cancellation, admin reactivation and suspension', async () => {
    const user = await makeUser('seeker');
    const sub = await subscriptionService.createPendingSubscription({ user, planId: seekerPlan._id });
    const payment = await makePendingPayment({ user, subscription: sub, plan: seekerPlan });
    const active = await subscriptionService.activateSubscription({ subscriptionId: sub._id, payment });
    assert.equal(active.status, 'active');
    assert.equal(active.creditPeriodKey, `${sub._id}:P0`);
    assert.equal(active.creditsAllocated, seekerPlan.aiCredits);

    const cancelled = await subscriptionService.cancelSubscription({ user, subscriptionId: sub._id, actor: user });
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(await creditService.getCreditBalance(user._id), 0);

    const reactivated = await subscriptionService.adminActivateSubscription({
      subscriptionId: sub._id,
      actor: admin,
      waivePayment: true,
      reason: 'Manual review approved',
    });
    assert.equal(reactivated.status, 'active');
    assert.equal(reactivated.creditPeriodKey, `${sub._id}:P1`);
    assert.equal(reactivated.creditsAllocated, seekerPlan.aiCredits * 2);

    const suspended = await subscriptionService.suspendSubscription({
      subscriptionId: sub._id,
      actor: admin,
      reason: 'Administrative hold',
    });
    assert.equal(suspended.status, 'suspended');
    assert.equal(await creditService.getCreditBalance(user._id), 0);
  });

  it('isolates credit mutations to the target user and blocks cross-user refunds', async () => {
    const owner = await makeUser('seeker');
    const other = await makeUser('seeker');
    await User.updateOne({ _id: owner._id }, { $set: { aiCredits: 10 } });
    await User.updateOne({ _id: other._id }, { $set: { aiCredits: 3 } });

    const debit = await creditService.debitCredits({
      user: owner._id,
      amount: 2,
      feature: 'ai_cv_review',
      referenceId: 'cross-user-debit',
    });
    assert.equal(debit.deducted, true);
    assert.equal(await creditService.getCreditBalance(owner._id), 8);
    assert.equal(await creditService.getCreditBalance(other._id), 3);

    await assert.rejects(
      () =>
        creditService.refundCredits({
          user: other._id,
          amount: 2,
          feature: 'ai_cv_review',
          referenceId: 'cross-user-debit',
        }),
      /existing applied debit/
    );
    assert.equal(await creditService.getCreditBalance(owner._id), 8);
    assert.equal(await creditService.getCreditBalance(other._id), 3);

    const expired = await creditService.expireUnusedCredits({ user: other._id, referenceId: 'cross-user-expire' });
    assert.equal(expired.expired, true);
    assert.equal(await creditService.getCreditBalance(other._id), 0);
    assert.equal(await creditService.getCreditBalance(owner._id), 8);
  });

  it('handles unsupported-transaction fallback and reconciles voided pending intents on standalone MongoDB', async () => {
    const user = await makeUser('seeker');
    await User.updateOne({ _id: user._id }, { $set: { aiCredits: 5 } });
    try {
      dbTransaction.__setTransactionsAvailableForTests(true);
      const debit = await creditService.debitCredits({
        user: user._id,
        amount: 2,
        feature: 'ai_cv_review',
        referenceId: 'tx-fallback-1',
      });
      assert.equal(debit.deducted, true);
      assert.equal(debit.balance, 3);
    } finally {
      dbTransaction.__setTransactionsAvailableForTests(null);
    }

    const unapplicable = await CreditTransaction.create({
      user: user._id,
      type: 'debit',
      amount: 999,
      balanceAfter: 0,
      state: 'pending',
      referenceId: 'pending-unapplicable',
    });
    await CreditTransaction.collection.updateOne(
      { _id: unapplicable._id },
      { $set: { updatedAt: new Date(Date.now() - 120000) } }
    );
    const result = await creditService.reconcileCreditState({ olderThanMs: 0 });
    assert.ok(result.voided >= 1);
    assert.equal((await CreditTransaction.findById(unapplicable._id)).state, 'void');
    assert.equal(await creditService.getCreditBalance(user._id), 3);
  });
});
