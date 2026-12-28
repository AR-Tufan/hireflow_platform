import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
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
let env;
let seedModule;
let employerPlan;
let seekerPlan;
let userCounter = 0;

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
    import('../src/config/env.js'),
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
  env = modules[10].env;
  seedModule = modules[11];

  await planService.ensureDefaultPlans();
  employerPlan = await planService.getPlanBySlug('employer-pro', 'employer');
  seekerPlan = await planService.getPlanBySlug('seeker-pro', 'seeker');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

async function makeUser(role = 'employer') {
  userCounter += 1;
  return User.create({
    name: `Test ${role} ${userCounter}`,
    email: `credit-${userCounter}@test.com`,
    password: 'password123',
    role,
    verificationStatus: role === 'employer' ? 'verified' : 'verified',
  });
}

async function makeVerifiedPayment({ user, subscription, plan }) {
  return Payment.create({
    user: user._id,
    subscription: subscription._id,
    transactionId: `TXN-${subscription._id}-${Date.now()}`,
    provider: 'sslcommerz',
    planSnapshot: { planId: plan._id, name: plan.name, slug: plan.slug, price: plan.price, currency: plan.currency },
    amount: plan.price,
    currency: plan.currency,
    status: 'paid',
    providerTransactionId: `PROV-${subscription._id}`,
    validationId: `VAL-${subscription._id}`,
    verifiedAt: new Date(),
  });
}

describe('Atomic AI credit allocation, debit and refund', () => {
  it('allocates monthly credits exactly once per billing period even under concurrent calls', async () => {
    const user = await makeUser();
    const sub = await subscriptionService.createPendingSubscription({ user, planId: employerPlan._id });
    await Subscription.updateOne({ _id: sub._id }, { $set: { status: 'active', creditPeriodKey: '' } });
    const active = await Subscription.findById(sub._id).populate('plan');

    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        creditService.allocateCreditsForPeriod({ user: user._id, subscription: active, periodIndex: 0 })
      )
    );
    assert.equal(results.filter((r) => r.allocated).length, 1);

    const balance = await creditService.getCreditBalance(user._id);
    assert.equal(balance, employerPlan.aiCredits);
    const credits = await CreditTransaction.find({ user: user._id, type: 'credit' });
    assert.equal(credits.length, 1);
    assert.equal(credits[0].balanceAfter, employerPlan.aiCredits);

    // A different billing period is allowed to allocate once.
    const second = await creditService.allocateCreditsForPeriod({ user: user._id, subscription: active, periodIndex: 1 });
    assert.equal(second.allocated, true);
    assert.equal(await creditService.getCreditBalance(user._id), employerPlan.aiCredits * 2);
    const refreshed = await Subscription.findById(sub._id);
    assert.equal(refreshed.creditPeriodKey, `${sub._id}:P1`);
    assert.equal(refreshed.creditsAllocated, employerPlan.aiCredits * 2);
  });

  it('deducts atomically, blocks negative balances and prevents duplicate deductions', async () => {
    const user = await makeUser('seeker');
    await User.updateOne({ _id: user._id }, { $set: { aiCredits: 5 } });

    const first = await creditService.debitCredits({
      user: user._id,
      amount: 2,
      feature: 'ai_cv_review',
      referenceId: 'op-review-1',
    });
    assert.equal(first.deducted, true);
    assert.equal(first.balance, 3);

    const duplicate = await creditService.debitCredits({
      user: user._id,
      amount: 2,
      feature: 'ai_cv_review',
      referenceId: 'op-review-1',
    });
    assert.equal(duplicate.deducted, false);
    assert.equal(duplicate.balance, 3);
    assert.equal(await creditService.getCreditBalance(user._id), 3);

    await assert.rejects(
      () => creditService.debitCredits({ user: user._id, amount: 10, feature: 'ai_cv_improvement', referenceId: 'op-too-big' }),
      /Insufficient AI credits/
    );
    assert.equal(await creditService.getCreditBalance(user._id), 3);

    // Concurrent debits cannot overspend the remaining balance.
    const attempts = await Promise.allSettled(
      Array.from({ length: 4 }, (_, index) =>
        creditService.debitCredits({
          user: user._id,
          amount: 2,
          feature: 'ai_cv_review',
          referenceId: `concurrent-${index}`,
        })
      )
    );
    assert.equal(attempts.filter((a) => a.status === 'fulfilled').length, 1);
    assert.equal(await creditService.getCreditBalance(user._id), 1);
    assert.ok((await User.findById(user._id)).aiCredits >= 0);

    const refund = await creditService.refundCredits({
      user: user._id,
      amount: 2,
      feature: 'ai_cv_review',
      referenceId: 'op-review-1',
    });
    assert.equal(refund.refunded, true);
    assert.equal(refund.balance, 3);
    const duplicateRefund = await creditService.refundCredits({
      user: user._id,
      amount: 2,
      feature: 'ai_cv_review',
      referenceId: 'op-review-1',
    });
    assert.equal(duplicateRefund.refunded, false);
    assert.equal(await creditService.getCreditBalance(user._id), 3);

    const summary = await creditService.getCreditSummary(user._id);
    assert.equal(summary.balance, 3);
    assert.equal(summary.totalDebited, 4);
    assert.equal(summary.totalRefunded, 2);
  });

  it('forfeits unused credits once without affecting a newer active subscription', async () => {
    const user = await makeUser('seeker');
    await User.updateOne({ _id: user._id }, { $set: { aiCredits: 12 } });

    const first = await creditService.expireUnusedCredits({ user: user._id, referenceId: 'expire-P0' });
    assert.equal(first.expired, true);
    assert.equal(first.balance, 0);
    assert.equal(first.transaction.amount, 12);
    assert.equal(first.transaction.subscription, null);

    const second = await creditService.expireUnusedCredits({ user: user._id, referenceId: 'expire-P0' });
    assert.equal(second.expired, false);

    const sub = await subscriptionService.createPendingSubscription({ user, planId: seekerPlan._id });
    await Subscription.updateOne({ _id: sub._id }, {
      $set: { status: 'active', startDate: new Date(), endDate: new Date(Date.now() + 86400000) },
    });
    await User.updateOne({ _id: user._id }, { $set: { aiCredits: 20 } });
    const protectedBalance = await creditService.expireUnusedCredits({ user: user._id, referenceId: 'expire-old' });
    assert.equal(protectedBalance.expired, false);
    assert.equal(protectedBalance.balance, 20);
  });

  it('stores the relevant subscription on new expiry transactions without changing existing behavior', async () => {
    const user = await makeUser('seeker');
    await User.updateOne({ _id: user._id }, { $set: { aiCredits: 50 } });
    const sub = await subscriptionService.createPendingSubscription({ user, planId: seekerPlan._id });
    await Subscription.updateOne(
      { _id: sub._id },
      { $set: { status: 'cancelled', cancelledAt: new Date(), cancellationReason: 'user_cancelled' } }
    );

    const result = await creditService.expireUnusedCredits({
      user: user._id,
      subscriptionId: sub._id,
      referenceId: 'expiry-with-subscription',
    });

    assert.equal(result.expired, true);
    assert.equal(result.balance, 0);
    assert.equal(result.transaction.subscription.toString(), sub._id.toString());
    assert.equal(result.transaction.referenceId, 'expiry-with-subscription');
    assert.equal(await creditService.getCreditBalance(user._id), 0);
  });
});

describe('Subscription activation safety and lifecycle', () => {
  it('rejects activation without a verified, matching paid payment', async () => {
    const user = await makeUser();
    const sub = await subscriptionService.createPendingSubscription({ user, planId: employerPlan._id });
    const unverified = await Payment.create({
      user: user._id,
      subscription: sub._id,
      transactionId: `TXN-pending-${sub._id}`,
      amount: employerPlan.price,
      currency: employerPlan.currency,
      status: 'pending',
    });
    await assert.rejects(
      () => subscriptionService.activateSubscription({ subscriptionId: sub._id, payment: unverified }),
      /verified payment/
    );

    const wrongAmount = await makeVerifiedPayment({ user, subscription: sub, plan: employerPlan });
    await Payment.updateOne({ _id: wrongAmount._id }, { $set: { amount: 1 } });
    const tamperedPayment = await Payment.findById(wrongAmount._id);
    await assert.rejects(
      () => subscriptionService.activateSubscription({ subscriptionId: sub._id, payment: tamperedPayment }),
      /does not match the checkout/
    );
  });

  it('activates once and allocates credits once for a verified payment (idempotent)', async () => {
    const user = await makeUser('seeker');
    const sub = await subscriptionService.createPendingSubscription({ user, planId: seekerPlan._id });
    const payment = await makeVerifiedPayment({ user, subscription: sub, plan: seekerPlan });

    const [first, second] = await Promise.all([
      subscriptionService.activateSubscription({ subscriptionId: sub._id, payment }),
      subscriptionService.activateSubscription({ subscriptionId: sub._id, payment }),
    ]);
    assert.equal(first.status, 'active');
    assert.equal(second.status, 'active');
    assert.equal(await creditService.getCreditBalance(user._id), seekerPlan.aiCredits);
    assert.equal(await CreditTransaction.countDocuments({ user: user._id, type: 'credit' }), 1);
    assert.equal(
      await Subscription.countDocuments({ user: user._id, status: 'active' }),
      1
    );
    const active = await subscriptionService.getActiveSubscription(user._id);
    assert.ok(active.endDate > active.startDate);

    const audit = await AuditLog.findOne({ action: 'subscription.activated', targetId: sub._id });
    assert.ok(audit);
  });

  it('prevents multiple active subscriptions under concurrent activation of separate pending records', async () => {
    const user = await makeUser();
    const firstSub = await subscriptionService.createPendingSubscription({ user, planId: employerPlan._id });
    await subscriptionService.cancelSubscription({ user, subscriptionId: firstSub._id, actor: user });
    const secondSub = await subscriptionService.createPendingSubscription({ user, planId: employerPlan._id });

    // Simulate a concurrent race where a second pending record bypasses service checks
    // directly at the DB layer; the partial unique index must still reject it.
    await assert.rejects(
      () => Subscription.create({ user: user._id, plan: employerPlan._id, userRole: 'employer', status: 'pending' }),
      (err) => err.code === 11000
    );

    const payment = await makeVerifiedPayment({ user, subscription: secondSub, plan: employerPlan });
    const results = await Promise.allSettled([
      subscriptionService.activateSubscription({ subscriptionId: firstSub._id, payment }),
      subscriptionService.activateSubscription({ subscriptionId: secondSub._id, payment }),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(await Subscription.countDocuments({ user: user._id, status: 'active' }), 1);
    assert.equal(await CreditTransaction.countDocuments({ user: user._id, type: 'credit' }), 1);
  });

  it('expires stale active subscriptions, forfeits credits and supports admin suspension/reactivation', async () => {
    const user = await makeUser('seeker');
    const sub = await subscriptionService.createPendingSubscription({ user, planId: seekerPlan._id });
    const payment = await makeVerifiedPayment({ user, subscription: sub, plan: seekerPlan });
    await subscriptionService.activateSubscription({ subscriptionId: sub._id, payment });
    assert.equal(await creditService.getCreditBalance(user._id), seekerPlan.aiCredits);

    await Subscription.updateOne({ _id: sub._id }, { $set: { endDate: new Date(Date.now() - 1000) } });
    const expired = await subscriptionService.expireStaleSubscriptions();
    assert.ok(expired.expired >= 1);
    assert.equal((await Subscription.findById(sub._id)).status, 'expired');
    assert.equal(await creditService.getCreditBalance(user._id), 0);

    const admin = await User.create({
      name: 'Admin', email: `admin-${userCounter}@test.com`, password: 'password123', role: 'admin',
    });
    const activated = await subscriptionService.adminActivateSubscription({
      subscriptionId: sub._id,
      actor: admin,
      waivePayment: true,
      reason: 'Manual reactivation after appeal',
    });
    assert.equal(activated.status, 'active');
    assert.equal(await creditService.getCreditBalance(user._id), seekerPlan.aiCredits);

    const suspended = await subscriptionService.suspendSubscription({
      subscriptionId: sub._id,
      reason: 'Policy review',
      actor: admin,
    });
    assert.equal(suspended.status, 'suspended');
    assert.equal(await creditService.getCreditBalance(user._id), 0);
    const audit = await AuditLog.findOne({ action: 'subscription.suspended', targetId: sub._id });
    assert.equal(audit.details.reason, 'custom_reason_provided');
  });
});

describe('Seed safety and audit sanitization', () => {
  it('redacts secrets and CV content from audit details', () => {
    const clean = auditService.sanitizeAuditDetails({
      planSlug: 'employer-pro',
      SSLCOMMERZ_STORE_PASSWORD: 'secret-pass',
      store_id: 'merchant-id',
      token: 'jwt-value',
      cvText: 'Private CV contents',
      note: 'Private CV contents under a harmless key',
      reason: 'Login failed: Bearer abcdefghijklmnopqrstuvwxyz123456',
      nested: { apiKey: 'key-value', price: 999 },
    });
    assert.equal(clean.planSlug, 'employer-pro');
    assert.equal(clean.SSLCOMMERZ_STORE_PASSWORD, undefined);
    assert.equal(clean.store_id, undefined);
    assert.equal(clean.token, undefined);
    assert.equal(clean.cvText, undefined);
    assert.equal(clean.note, undefined);
    assert.equal(clean.nested, undefined);
    assert.equal(JSON.stringify(clean).includes('Private CV contents'), false);
    assert.equal(JSON.stringify(clean).includes('abcdefghijklmnopqrstuvwxyz123456'), false);
    assert.equal(clean.reason, 'custom_reason_provided');
  });

  it('blocks destructive seeding in production, without opt-in, and against non-local databases', () => {
    const previousNodeEnv = env.nodeEnv;
    const previousProcessEnv = process.env.NODE_ENV;
    const previousAllow = env.allowDestructiveSeed;
    try {
      const localUri = 'mongodb://127.0.0.1:27017/hireflow_dev';
      const remoteUri = 'mongodb+srv://user:pass@cluster0.example.mongodb.net/hireflow_prod';

      assert.throws(
        () => seedModule.assertDestructiveSeedAllowed({ mongoUri: localUri, nodeEnv: 'development', allowDestructiveSeed: false }),
        /ALLOW_DESTRUCTIVE_SEED=true/
      );
      assert.throws(
        () => seedModule.assertDestructiveSeedAllowed({
          mongoUri: remoteUri,
          nodeEnv: 'development',
          allowDestructiveSeed: true,
          confirmDestructiveDb: '',
        }),
        /non-local MongoDB database/
      );
      assert.throws(
        () => seedModule.assertDestructiveSeedAllowed({
          mongoUri: remoteUri,
          nodeEnv: 'test',
          allowDestructiveSeed: true,
          confirmDestructiveDb: '',
        }),
        /non-local MongoDB database/
      );
      assert.doesNotThrow(() =>
        seedModule.assertDestructiveSeedAllowed({
          mongoUri: remoteUri,
          nodeEnv: 'development',
          allowDestructiveSeed: true,
          confirmDestructiveDb: 'hireflow_prod',
        })
      );

      env.nodeEnv = 'development';
      process.env.NODE_ENV = 'development';
      env.allowDestructiveSeed = true;
      assert.doesNotThrow(() => seedModule.assertDestructiveSeedAllowed({ mongoUri: localUri }));

      env.nodeEnv = 'production';
      process.env.NODE_ENV = 'production';
      env.allowDestructiveSeed = true;
      assert.throws(() => seedModule.assertDestructiveSeedAllowed({ mongoUri: localUri }), /disabled in production/);

      env.nodeEnv = 'test';
      process.env.NODE_ENV = 'test';
      env.allowDestructiveSeed = false;
      assert.doesNotThrow(() => seedModule.assertDestructiveSeedAllowed({ mongoUri: localUri }));
    } finally {
      env.nodeEnv = previousNodeEnv;
      process.env.NODE_ENV = previousProcessEnv;
      env.allowDestructiveSeed = previousAllow;
    }
  });
});
