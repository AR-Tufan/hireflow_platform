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
let seedModule;

let employerPlan;
let seekerPlan;
let admin;
let userCounter = 0;

async function makeUser(role = 'seeker') {
  userCounter += 1;
  return User.create({
    name: `Hardening ${role} ${userCounter}`,
    email: `hardening-${userCounter}@test.com`,
    password: 'password123',
    role,
    verificationStatus: 'verified',
  });
}

async function makePendingPayment({ user, subscription, plan }) {
  return Payment.create({
    user: user._id,
    subscription: subscription._id,
    transactionId: `TXN-harden-${subscription._id}-${Math.random()}`,
    planSnapshot: { planId: plan._id, name: plan.name, slug: plan.slug, price: plan.price, currency: plan.currency },
    amount: plan.price,
    currency: plan.currency,
    status: 'paid',
    providerTransactionId: `PROV-harden-${subscription._id}-${Math.random()}`,
    validationId: `VAL-harden-${subscription._id}-${Math.random()}`,
    verifiedAt: new Date(),
  });
}

async function makeStalePendingIntent({ user, type, amount, referenceId, extra = {} }) {
  const intent = await CreditTransaction.create({
    user: user._id,
    type,
    amount,
    balanceAfter: 0,
    state: 'pending',
    referenceId,
    ...extra,
  });
  // Move updatedAt past the reconciliation grace window without Mongoose timestamps.
  await CreditTransaction.collection.updateOne(
    { _id: intent._id },
    { $set: { updatedAt: new Date(Date.now() - 120000) } }
  );
  return intent;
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

async function captureErrors(fn) {
  const original = console.error;
  const lines = [];
  console.error = (...args) => lines.push(args.map((arg) => String(arg)).join(' '));
  try {
    return { result: await fn(), lines };
  } finally {
    console.error = original;
  }
}

async function concurrentReconciliations(count = 5) {
  const results = await Promise.all(
    Array.from({ length: count }, () => creditService.reconcileCreditState({ olderThanMs: 0 }))
  );
  return {
    reconciled: results.reduce((sum, r) => sum + r.reconciled, 0),
    voided: results.reduce((sum, r) => sum + r.voided, 0),
  };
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
  seedModule = modules[10];

  await planService.ensureDefaultPlans();
  employerPlan = await planService.getPlanBySlug('employer-pro', 'employer');
  seekerPlan = await planService.getPlanBySlug('seeker-pro', 'seeker');
  admin = await makeUser('admin');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('Concurrent reconciliation double-apply prevention', () => {
  it('applies a pending debit exactly once when reconciliation workers run concurrently', async () => {
    const user = await makeUser();
    await User.updateOne({ _id: user._id }, { $set: { aiCredits: 10 } });
    const intent = await makeStalePendingIntent({
      user,
      type: 'debit',
      amount: 3,
      referenceId: 'concurrent-debit-1',
    });

    const totals = await concurrentReconciliations();
    assert.equal(totals.reconciled, 1);
    assert.equal(totals.voided, 0);
    assert.equal(await creditService.getCreditBalance(user._id), 7);
    assert.equal(await CreditTransaction.countDocuments({ user: user._id, state: 'applied' }), 1);
    const finalIntent = await CreditTransaction.findById(intent._id).lean();
    assert.equal(finalIntent.state, 'applied');
    assert.equal(finalIntent.balanceAfter, 7);
    assert.equal(finalIntent.reconcileLock ?? null, null);
    const refreshedUser = await User.findById(user._id).lean();
    assert.deepEqual(refreshedUser.creditState.appliedReferences, []);
  });

  it('applies pending credit, refund and expiry intents exactly once under concurrency', async () => {
    const creditUser = await makeUser('seeker');
    const sub = await Subscription.create({
      user: creditUser._id,
      plan: seekerPlan._id,
      userRole: 'seeker',
      status: 'pending',
    });
    const periodKey = `${sub._id}:P0`;
    await makeStalePendingIntent({
      user: creditUser,
      type: 'credit',
      amount: seekerPlan.aiCredits,
      referenceId: `allocate:${periodKey}`,
      extra: { subscription: sub._id, periodKey },
    });

    const refundUser = await makeUser('seeker');
    await User.updateOne({ _id: refundUser._id }, { $set: { aiCredits: 3 } });
    await makeStalePendingIntent({
      user: refundUser,
      type: 'refund',
      amount: 2,
      referenceId: 'refund:concurrent-original-debit',
      extra: { refundOf: 'concurrent-original-debit' },
    });

    const expiryUser = await makeUser('seeker');
    await User.updateOne({ _id: expiryUser._id }, { $set: { aiCredits: 4 } });
    await makeStalePendingIntent({
      user: expiryUser,
      type: 'expiry',
      amount: 1,
      referenceId: 'expiry:concurrent-1',
    });

    const totals = await concurrentReconciliations();
    assert.equal(totals.reconciled, 3);
    assert.equal(totals.voided, 0);
    assert.equal(await creditService.getCreditBalance(creditUser._id), seekerPlan.aiCredits);
    assert.equal((await Subscription.findById(sub._id)).creditPeriodKey, periodKey);
    assert.equal((await Subscription.findById(sub._id)).creditsAllocated, seekerPlan.aiCredits);
    assert.equal(await creditService.getCreditBalance(refundUser._id), 5);
    assert.equal(await creditService.getCreditBalance(expiryUser._id), 0);
    const expiryIntent = await CreditTransaction.findOne({ referenceId: 'expiry:concurrent-1' }).lean();
    assert.equal(expiryIntent.amount, 4);
    assert.equal(expiryIntent.state, 'applied');
    assert.equal(
      await CreditTransaction.countDocuments({
        state: 'applied',
        user: { $in: [creditUser._id, refundUser._id, expiryUser._id] },
      }),
      3
    );
  });

  it('finalizes an interrupted already-applied intent exactly once under concurrency', async () => {
    const user = await makeUser('seeker');
    const sub = await Subscription.create({
      user: user._id,
      plan: seekerPlan._id,
      userRole: 'seeker',
      status: 'pending',
    });
    const periodKey = `${sub._id}:P0`;
    const referenceId = `allocate:${periodKey}`;
    await makeStalePendingIntent({
      user,
      type: 'credit',
      amount: seekerPlan.aiCredits,
      referenceId,
      extra: { subscription: sub._id, periodKey },
    });
    await User.updateOne(
      { _id: user._id },
      {
        $set: { aiCredits: seekerPlan.aiCredits },
        $addToSet: { 'creditState.allocatedPeriods': periodKey },
        $push: { 'creditState.appliedReferences': referenceId },
      }
    );

    const totals = await concurrentReconciliations();
    assert.equal(totals.reconciled, 1);
    assert.equal(totals.voided, 0);
    assert.equal(await creditService.getCreditBalance(user._id), seekerPlan.aiCredits);
    assert.equal((await Subscription.findById(sub._id)).creditsAllocated, seekerPlan.aiCredits);
    assert.equal(await CreditTransaction.countDocuments({ referenceId, state: 'applied' }), 1);
    const refreshedUser = await User.findById(user._id).lean();
    assert.deepEqual(refreshedUser.creditState.appliedReferences, []);
  });

  it('voids an unapplicable intent once and reclaims an expired claim without double-applying', async () => {
    const user = await makeUser();
    await User.updateOne({ _id: user._id }, { $set: { aiCredits: 0 } });
    await makeStalePendingIntent({
      user,
      type: 'debit',
      amount: 5,
      referenceId: 'concurrent-unapplicable',
    });
    const voidTotals = await concurrentReconciliations();
    assert.equal(voidTotals.reconciled, 0);
    assert.equal(voidTotals.voided, 1);
    const voidedIntent = await CreditTransaction.findOne({ referenceId: 'concurrent-unapplicable' }).lean();
    assert.equal(voidedIntent.state, 'void');
    assert.equal(voidedIntent.reconcileLock ?? null, null);
    assert.equal(await creditService.getCreditBalance(user._id), 0);

    await User.updateOne({ _id: user._id }, { $set: { aiCredits: 2 } });
    const locked = await makeStalePendingIntent({
      user,
      type: 'debit',
      amount: 1,
      referenceId: 'concurrent-expired-claim',
    });
    await CreditTransaction.updateOne(
      { _id: locked._id },
      { $set: { reconcileLock: new Date(Date.now() + 60000) } }
    );
    assert.deepEqual(await creditService.reconcileCreditState({ olderThanMs: 0 }), { reconciled: 0, voided: 0 });
    assert.equal(await creditService.getCreditBalance(user._id), 2);

    await CreditTransaction.updateOne(
      { _id: locked._id },
      { $set: { reconcileLock: new Date(Date.now() - 1000) } }
    );
    const claimTotals = await concurrentReconciliations();
    assert.equal(claimTotals.reconciled, 1);
    assert.equal(claimTotals.voided, 0);
    assert.equal(await creditService.getCreditBalance(user._id), 1);
    assert.equal((await CreditTransaction.findById(locked._id).lean()).state, 'applied');
  });
});

describe('Multi-host seed URI parsing and production protection', () => {
  it('parses comma-separated hosts and treats a URI as local only when every host is local', () => {
    assert.deepEqual(
      seedModule.parseMongoTarget('mongodb://127.0.0.1:27017,localhost:27018/hireflow?replicaSet=rs0'),
      {
        host: '127.0.0.1',
        hosts: ['127.0.0.1', 'localhost'],
        dbName: 'hireflow',
        isLocal: true,
      }
    );
    assert.deepEqual(
      seedModule.parseMongoTarget('mongodb://[::1]:27017,127.0.0.1:27018/hireflow'),
      {
        host: '::1',
        hosts: ['::1', '127.0.0.1'],
        dbName: 'hireflow',
        isLocal: true,
      }
    );
    const mixed = seedModule.parseMongoTarget('mongodb://127.0.0.1:27017,prod.example.com:27017/hireflow_prod');
    assert.equal(mixed.isLocal, false);
    assert.deepEqual(mixed.hosts, ['127.0.0.1', 'prod.example.com']);

    const remoteWithAuth = seedModule.parseMongoTarget(
      'mongodb://user:pass@h1.example.com:27017,h2.example.com:27017/hireflow_prod?replicaSet=rs0'
    );
    assert.equal(remoteWithAuth.isLocal, false);
    assert.equal(remoteWithAuth.dbName, 'hireflow_prod');
    assert.deepEqual(remoteWithAuth.hosts, ['h1.example.com', 'h2.example.com']);

    assert.throws(
      () => seedModule.assertDestructiveSeedAllowed({
        mongoUri: 'mongodb://127.0.0.1:27017,prod.example.com:27017/hireflow_prod',
        nodeEnv: 'development',
        allowDestructiveSeed: true,
        confirmDestructiveDb: '',
      }),
      /non-local MongoDB database/
    );
    assert.doesNotThrow(() =>
      seedModule.assertDestructiveSeedAllowed({
        mongoUri: 'mongodb://127.0.0.1:27017,prod.example.com:27017/hireflow_prod',
        nodeEnv: 'development',
        allowDestructiveSeed: true,
        confirmDestructiveDb: 'hireflow_prod',
      })
    );
    assert.doesNotThrow(() =>
      seedModule.assertDestructiveSeedAllowed({
        mongoUri: 'mongodb://127.0.0.1:27017,localhost:27018/hireflow',
        nodeEnv: 'test',
        allowDestructiveSeed: false,
        confirmDestructiveDb: '',
      })
    );
  });

  it('always refuses destructive seeding when process.env.NODE_ENV is production', () => {
    const previous = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      assert.throws(
        () => seedModule.assertDestructiveSeedAllowed({
          mongoUri: 'mongodb://127.0.0.1:27017/hireflow',
          nodeEnv: 'test',
          allowDestructiveSeed: true,
          confirmDestructiveDb: 'hireflow',
        }),
        /disabled in production/
      );
      assert.throws(
        () => seedModule.assertDestructiveSeedAllowed({
          mongoUri: 'mongodb+srv://user:pass@cluster0.example.mongodb.net/hireflow_prod',
          nodeEnv: 'development',
          allowDestructiveSeed: true,
          confirmDestructiveDb: 'hireflow_prod',
        }),
        /disabled in production/
      );
    } finally {
      process.env.NODE_ENV = previous || 'test';
    }
  });
});

describe('Concurrent default-plan upsert', () => {
  it('tolerates unique-slug upsert races without hiding unrelated errors', async () => {
    const priceBefore = employerPlan.price;
    await SubscriptionPlan.deleteOne({ _id: employerPlan._id });
    const results = await Promise.all([
      planService.ensureDefaultPlans(),
      planService.ensureDefaultPlans(),
      planService.ensureDefaultPlans(),
    ]);
    assert.equal(results.reduce((sum, n) => sum + n, 0), 1);
    const restored = await SubscriptionPlan.findOne({ slug: 'employer-pro' }).lean();
    assert.equal(restored.price, priceBefore);
    assert.equal(await SubscriptionPlan.countDocuments({ slug: 'employer-pro' }), 1);

    const outage = Object.assign(new Error('simulated database outage'), { code: 12345 });
    await withPatchedMethod(
      SubscriptionPlan,
      'updateOne',
      async () => {
        throw outage;
      },
      async () => {
        await assert.rejects(() => planService.ensureDefaultPlans(), /simulated database outage/);
      }
    );
  });
});

describe('Admin justification and safe logging', () => {
  it('persists a bounded, scrubbed admin justification only for admin-only actions', async () => {
    assert.equal(
      auditService.sanitizeAuditDetails({ adminJustification: 'should be dropped' }).adminJustification,
      undefined
    );
    const scrubbed = auditService.sanitizeAuditDetails(
      { adminJustification: `Token sk-abcdefghijklmnopqrstuvwxyz123456 Appeal approved ${'x'.repeat(400)}` },
      0,
      { allowAdminJustification: true }
    );
    assert.ok(scrubbed.adminJustification.startsWith('Token [REDACTED] Appeal approved'));
    assert.equal(scrubbed.adminJustification.includes('abcdefghijklmnopqrstuvwxyz123456'), false);
    assert.ok(scrubbed.adminJustification.length <= 300);

    await auditService.recordAudit({
      action: 'subscription.activated',
      targetType: 'Subscription',
      details: { adminJustification: 'Non-admin action must not persist this' },
    });
    assert.equal(
      await AuditLog.countDocuments({ 'details.adminJustification': { $exists: true } }),
      0
    );

    const user = await makeUser('seeker');
    const sub = await subscriptionService.createPendingSubscription({ user, planId: seekerPlan._id });
    const payment = await makePendingPayment({ user, subscription: sub, plan: seekerPlan });
    await subscriptionService.activateSubscription({ subscriptionId: sub._id, payment });
    await subscriptionService.suspendSubscription({ subscriptionId: sub._id, actor: admin, reason: 'Review' });

    const reason = `Token sk-zxcvbnmasdfghjklqwerty and store_id=merchant99 Appeal ${'A'.repeat(400)}`;
    await subscriptionService.adminActivateSubscription({
      subscriptionId: sub._id,
      actor: admin,
      waivePayment: true,
      reason,
    });
    const audit = await AuditLog.findOne({ action: 'subscription.admin_activated', targetId: sub._id }).lean();
    assert.equal(audit.details.reason, 'custom_reason_provided');
    assert.equal(audit.details.waivePayment, true);
    assert.ok(audit.details.adminJustification.includes('[REDACTED]'));
    assert.ok(audit.details.adminJustification.includes('Appeal'));
    assert.equal(audit.details.adminJustification.includes('zxcvbnmasdfghjklqwerty'), false);
    assert.equal(audit.details.adminJustification.includes('merchant99'), false);
    assert.ok(audit.details.adminJustification.length <= 300);
  });

  it('does not echo raw error messages in non-fatal audit and credit logs', async () => {
    const { lines: auditLines } = await captureErrors(async () => {
      await withPatchedMethod(
        AuditLog,
        'create',
        async () => {
          throw new Error('mongodb://admin:TopSecretPass@cluster0.example.mongodb.net/hireflow failed');
        },
        async () => {
          assert.equal(await auditService.recordAudit({ action: 'test.action', targetType: 'User' }), null);
        }
      );
    });
    assert.ok(auditLines.length >= 1);
    assert.equal(auditLines.join(' ').includes('TopSecretPass'), false);
    assert.equal(auditLines.join(' ').includes('mongodb://'), false);

    const user = await makeUser();
    await User.updateOne({ _id: user._id }, { $set: { aiCredits: 5 } });
    const { lines: creditLines } = await captureErrors(async () => {
      await withPatchedMethod(
        CreditTransaction,
        'findByIdAndUpdate',
        async () => {
          throw new Error('SENSITIVE_CV_TEXT leaked in finalization failure');
        },
        async () => {
          await withPatchedMethod(
            CreditTransaction,
            'updateOne',
            async function (original, filter, update) {
              if (update?.$set?.state === 'void') {
                throw new Error('SENSITIVE_VOID_DETAIL leaked while voiding intent');
              }
              return original.call(this, filter, update);
            },
            async () => {
              await assert.rejects(
                () => creditService.debitCredits({ user: user._id, amount: 2, feature: 'x', referenceId: 'log-sanitize-debit' }),
                /SENSITIVE_CV_TEXT/
              );
            }
          );
        }
      );
    });
    assert.ok(creditLines.length >= 1);
    assert.equal(creditLines.join(' ').includes('SENSITIVE_CV_TEXT'), false);
    assert.equal(creditLines.join(' ').includes('SENSITIVE_VOID_DETAIL'), false);
    assert.equal(await creditService.getCreditBalance(user._id), 5);
    assert.equal((await CreditTransaction.findOne({ referenceId: 'log-sanitize-debit' }).lean()).state, 'pending');

    await makeStalePendingIntent({ user, type: 'debit', amount: 1, referenceId: 'log-sanitize-reconcile' });
    const { lines: reconcileLines } = await captureErrors(async () => {
      await withPatchedMethod(
        User,
        'findById',
        async () => ({
          select: async () => {
            throw new Error('SENSITIVE_RECONCILE_DETAIL leaked');
          },
        }),
        async () => {
          await creditService.reconcileCreditState({ olderThanMs: 0 });
        }
      );
    });
    assert.ok(reconcileLines.length >= 1);
    assert.equal(reconcileLines.join(' ').includes('SENSITIVE_RECONCILE_DETAIL'), false);
  });
});
