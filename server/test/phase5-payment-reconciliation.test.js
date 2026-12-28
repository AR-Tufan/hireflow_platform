import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import { ApiError } from '../src/utils/apiError.js';

let mongod;
let User;
let Subscription;
let Payment;
let CreditTransaction;
let planService;
let paymentService;
let employerPlan;
let userCounter = 0;

function gatewayValidation(transactionId, overrides = {}) {
  return {
    status: 'VALIDATED',
    tranId: transactionId,
    valId: undefined,
    amount: employerPlan.price,
    currency: 'BDT',
    currencyAmount: employerPlan.price,
    currencyType: 'BDT',
    riskLevel: 0,
    ...overrides,
  };
}

async function makeUser() {
  userCounter += 1;
  return User.create({
    name: `Reconciliation User ${userCounter}`,
    email: `reconcile-${userCounter}@test.com`,
    password: 'password123',
    role: 'employer',
    verificationStatus: 'verified',
  });
}

async function createPendingCheckout(user, transactionId) {
  return paymentService.createCheckout({
    user,
    planId: employerPlan._id,
    transactionId,
    gatewayClient: {
      async initiateSession() {
        return {
          gatewayPageUrl: 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=TEST',
          sessionKey: 'TEST',
        };
      },
    },
  });
}

async function markPaymentStale(transactionId) {
  await Payment.collection.updateOne(
    { transactionId },
    { $set: { createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } }
  );
}

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGO_URI = mongod.getUri();
  process.env.NODE_ENV = 'test';
  await mongoose.connect(process.env.MONGO_URI);

  const modules = await Promise.all([
    import('../src/models/User.js'),
    import('../src/models/Subscription.js'),
    import('../src/models/Payment.js'),
    import('../src/models/CreditTransaction.js'),
    import('../src/services/plan.service.js'),
    import('../src/services/payment.service.js'),
  ]);
  User = modules[0].default;
  Subscription = modules[1].default;
  Payment = modules[2].default;
  CreditTransaction = modules[3].default;
  planService = modules[4];
  paymentService = modules[5];

  await planService.ensureDefaultPlans();
  employerPlan = await planService.getPlanBySlug('employer-pro', 'employer');
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Subscription.deleteMany({}),
    Payment.deleteMany({}),
    CreditTransaction.deleteMany({}),
  ]);
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('F5: SSLCommerz payment reconciliation', () => {
  it('finds a stale pending payment and settles it', async () => {
    const user = await makeUser();
    const transactionId = 'HF_RECON_STALE';
    await createPendingCheckout(user, transactionId);
    await markPaymentStale(transactionId);

    const result = await paymentService.reconcilePendingPayments({
      olderThanMs: 0,
      gatewayClient: {
        async validateByTranId() {
          return gatewayValidation(transactionId);
        },
      },
    });

    assert.equal(result.examined, 1);
    assert.equal(result.settled, 1);
    assert.equal((await Payment.findOne({ transactionId })).status, 'paid');
    assert.equal((await Subscription.findOne({ user: user._id })).status, 'active');
  });

  it('uses gateway-confirmed success and activates once', async () => {
    const user = await makeUser();
    const transactionId = 'HF_RECON_SUCCESS';
    await createPendingCheckout(user, transactionId);

    const result = await paymentService.reconcilePayment({
      paymentId: (await Payment.findOne({ transactionId }))._id,
      gatewayClient: {
        async validateByTranId() {
          return gatewayValidation(transactionId);
        },
      },
    });

    assert.equal(result.status, 'paid');
    assert.equal((await User.findById(user._id)).aiCredits, employerPlan.aiCredits);
  });

  it('marks a gateway-confirmed failed payment failed without activation', async () => {
    const user = await makeUser();
    const transactionId = 'HF_RECON_FAILED';
    await createPendingCheckout(user, transactionId);

    const result = await paymentService.reconcilePayment({
      paymentId: (await Payment.findOne({ transactionId }))._id,
      gatewayClient: {
        async validateByTranId() {
          return gatewayValidation(transactionId, { status: 'FAILED' });
        },
      },
    });

    assert.equal(result.status, 'failed');
    assert.equal((await Payment.findOne({ transactionId })).status, 'failed');
    assert.equal((await Subscription.findOne({ user: user._id })).status, 'pending');
  });

  it('keeps a gateway timeout unresolved and allows a later retry', async () => {
    const user = await makeUser();
    const transactionId = 'HF_RECON_TIMEOUT';
    await createPendingCheckout(user, transactionId);
    const payment = await Payment.findOne({ transactionId });

    const unresolved = await paymentService.reconcilePayment({
      paymentId: payment._id,
      gatewayClient: {
        async validateByTranId() {
          throw new ApiError(503, 'Payment gateway is temporarily unavailable');
        },
      },
    });
    assert.equal(unresolved.status, 'unresolved');
    assert.equal((await Payment.findById(payment._id)).status, 'pending');
    assert.equal((await Payment.findById(payment._id)).reconciliationLock, null);

    const retry = await paymentService.reconcilePayment({
      paymentId: payment._id,
      gatewayClient: {
        async validateByTranId() {
          return gatewayValidation(transactionId);
        },
      },
    });
    assert.equal(retry.status, 'paid');
  });

  it('marks amount mismatch as failed', async () => {
    const user = await makeUser();
    const transactionId = 'HF_RECON_AMOUNT';
    await createPendingCheckout(user, transactionId);

    const result = await paymentService.reconcilePayment({
      paymentId: (await Payment.findOne({ transactionId }))._id,
      gatewayClient: {
        async validateByTranId() {
          return gatewayValidation(transactionId, {
            amount: employerPlan.price + 1,
            currencyAmount: employerPlan.price + 1,
          });
        },
      },
    });

    assert.equal(result.status, 'failed');
    assert.equal((await Payment.findOne({ transactionId })).status, 'failed');
  });

  it('marks currency mismatch as failed', async () => {
    const user = await makeUser();
    const transactionId = 'HF_RECON_CURRENCY';
    await createPendingCheckout(user, transactionId);

    const result = await paymentService.reconcilePayment({
      paymentId: (await Payment.findOne({ transactionId }))._id,
      gatewayClient: {
        async validateByTranId() {
          return gatewayValidation(transactionId, {
            currency: 'USD',
            currencyType: 'USD',
          });
        },
      },
    });

    assert.equal(result.status, 'failed');
    assert.equal((await Payment.findOne({ transactionId })).status, 'failed');
  });

  it('marks transaction ID mismatch as failed', async () => {
    const user = await makeUser();
    const transactionId = 'HF_RECON_TXN';
    await createPendingCheckout(user, transactionId);

    const result = await paymentService.reconcilePayment({
      paymentId: (await Payment.findOne({ transactionId }))._id,
      gatewayClient: {
        async validateByTranId() {
          return gatewayValidation('HF_RECON_OTHER');
        },
      },
    });

    assert.equal(result.status, 'failed');
    assert.equal((await Payment.findOne({ transactionId })).status, 'failed');
  });

  it('marks an expired gateway-paid payment for manual reconciliation', async () => {
    const user = await makeUser();
    const transactionId = 'HF_RECON_EXPIRED';
    const checkout = await createPendingCheckout(user, transactionId);
    await Subscription.collection.updateOne(
      { _id: checkout.subscription._id },
      { $set: { createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } }
    );

    const result = await paymentService.reconcilePendingPayments({
      olderThanMs: 24 * 60 * 60 * 1000,
      gatewayClient: {
        async validateByTranId() {
          return gatewayValidation(transactionId);
        },
      },
    });

    assert.equal(result.expired, 1);
    assert.equal((await Payment.findOne({ transactionId })).status, 'paid');
    assert.equal((await Subscription.findById(checkout.subscription._id)).status, 'pending');
  });

  it('does not revalidate an already settled payment', async () => {
    const user = await makeUser();
    const transactionId = 'HF_RECON_ALREADY';
    await createPendingCheckout(user, transactionId);
    await paymentService.verifyAndSettle({
      transactionId,
      gatewayClient: {
        async validateByTranId() {
          return gatewayValidation(transactionId);
        },
      },
    });

    let validationCalls = 0;
    const result = await paymentService.reconcilePayment({
      paymentId: (await Payment.findOne({ transactionId }))._id,
      gatewayClient: {
        async validateByTranId() {
          validationCalls += 1;
          return gatewayValidation(transactionId);
        },
      },
    });

    assert.equal(result.status, 'already_settled');
    assert.equal(validationCalls, 0);
  });

  it('activates a gateway-paid payment whose subscription remained pending', async () => {
    const user = await makeUser();
    const transactionId = 'HF_RECON_PAID_PENDING';
    await createPendingCheckout(user, transactionId);
    const payment = await Payment.findOne({ transactionId });
    await Payment.updateOne(
      { _id: payment._id },
      { $set: { status: 'paid', verifiedAt: new Date(), providerTransactionId: transactionId } }
    );

    let validationCalls = 0;
    const result = await paymentService.reconcilePayment({
      paymentId: payment._id,
      gatewayClient: {
        async validateByTranId() {
          validationCalls += 1;
          return gatewayValidation(transactionId);
        },
      },
    });

    assert.equal(result.status, 'paid');
    assert.equal(validationCalls, 0);
    assert.equal((await Subscription.findOne({ user: user._id })).status, 'active');
    assert.equal((await User.findById(user._id)).aiCredits, employerPlan.aiCredits);
  });

  it('batch reconciliation detects a paid payment with a pending subscription', async () => {
    const user = await makeUser();
    const transactionId = 'HF_RECON_BATCH_PAID_PENDING';
    await createPendingCheckout(user, transactionId);
    const payment = await Payment.findOne({ transactionId });
    await Payment.updateOne(
      { _id: payment._id },
      { $set: { status: 'paid', verifiedAt: new Date(), providerTransactionId: transactionId } }
    );

    const result = await paymentService.reconcilePendingPayments({
      olderThanMs: 24 * 60 * 60 * 1000,
      gatewayClient: {
        async validateByTranId() {
          throw new Error('gateway must not be called for an already paid payment');
        },
      },
    });

    assert.equal(result.examined, 1);
    assert.equal(result.settled, 1);
    assert.equal((await Subscription.findOne({ user: user._id })).status, 'active');
    assert.equal((await User.findById(user._id)).aiCredits, employerPlan.aiCredits);
  });

  it('makes duplicate reconciliation idempotent and allocates credits once', async () => {
    const user = await makeUser();
    const transactionId = 'HF_RECON_DUPLICATE';
    await createPendingCheckout(user, transactionId);
    const payment = await Payment.findOne({ transactionId });
    let validationCalls = 0;
    const gatewayClient = {
      async validateByTranId() {
        validationCalls += 1;
        return gatewayValidation(transactionId);
      },
    };

    const attempts = await Promise.all([
      paymentService.reconcilePayment({ paymentId: payment._id, gatewayClient }),
      paymentService.reconcilePayment({ paymentId: payment._id, gatewayClient }),
    ]);

    assert.equal(attempts.some((item) => item.status === 'paid'), true);
    assert.equal(validationCalls, 1);
    assert.equal((await User.findById(user._id)).aiCredits, employerPlan.aiCredits);
    assert.equal((await Subscription.findOne({ user: user._id })).status, 'active');
  });

  it('protects an already active subscription from pending-payment reconciliation', async () => {
    const user = await makeUser();
    const transactionId = 'HF_RECON_ACTIVE';
    const checkout = await createPendingCheckout(user, transactionId);
    await Subscription.updateOne(
      { _id: checkout.subscription._id },
      {
        $set: {
          status: 'active',
          startDate: new Date(),
          endDate: new Date(Date.now() + 60 * 60 * 1000),
          lastPayment: null,
        },
      }
    );

    let validationCalls = 0;
    const result = await paymentService.reconcilePayment({
      paymentId: (await Payment.findOne({ transactionId }))._id,
      gatewayClient: {
        async validateByTranId() {
          validationCalls += 1;
          return gatewayValidation(transactionId);
        },
      },
    });

    assert.equal(result.status, 'active_subscription_protected');
    assert.equal(validationCalls, 0);
    assert.equal((await Payment.findOne({ transactionId })).status, 'pending');
    assert.equal((await Subscription.findById(checkout.subscription._id)).status, 'active');
  });
});
