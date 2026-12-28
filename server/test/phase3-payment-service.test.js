import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { buildCheckoutResponse } from '../src/controllers/payment.controller.js';

let mongod;
let User;
let Subscription;
let Payment;
let planService;
let paymentService;
let employerPlan;
let userCounter = 0;

function gatewayValidation(overrides = {}) {
  return {
    status: 'VALIDATED',
    tranId: 'HF_TEST_VALID_01',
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
    name: `Payment User ${userCounter}`,
    email: `payment-${userCounter}@test.com`,
    password: 'password123',
    role: 'employer',
    phone: '01700000000',
    location: 'Dhaka',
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

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGO_URI = mongod.getUri();
  process.env.NODE_ENV = 'test';
  await mongoose.connect(process.env.MONGO_URI);

  const modules = await Promise.all([
    import('../src/models/User.js'),
    import('../src/models/Subscription.js'),
    import('../src/models/Payment.js'),
    import('../src/services/plan.service.js'),
    import('../src/services/payment.service.js'),
  ]);
  User = modules[0].default;
  Subscription = modules[1].default;
  Payment = modules[2].default;
  planService = modules[3];
  paymentService = modules[4];

  await planService.ensureDefaultPlans();
  employerPlan = await planService.getPlanBySlug('employer-pro', 'employer');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('F2: payment service and checkout initiation', () => {
  it('creates the pending checkout and calls the gateway with snapshot values', async () => {
    const user = await makeUser();
    const calls = [];
    const result = await paymentService.createCheckout({
      user,
      planId: employerPlan._id,
      transactionId: 'HF_TEST_PAYMENT_01',
      gatewayClient: {
        async initiateSession(input) {
          calls.push(input);
          return {
            gatewayPageUrl: 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=TEST',
            sessionKey: 'TEST',
          };
        },
      },
    });

    assert.equal(result.subscription.status, 'pending');
    assert.equal(result.payment.status, 'pending');
    assert.equal(result.payment.transactionId, 'HF_TEST_PAYMENT_01');
    assert.equal(result.payment.amount, employerPlan.price);
    assert.equal(result.payment.currency, 'BDT');
    assert.equal(result.gatewayPageUrl, 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=TEST');
    assert.equal(result.sessionKey, 'TEST');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].transactionId, 'HF_TEST_PAYMENT_01');
    assert.equal(calls[0].amount, employerPlan.price);
    assert.equal(calls[0].currency, 'BDT');
    assert.equal(calls[0].subscriptionId, result.subscription._id.toString());
    assert.equal(calls[0].userId, user._id.toString());
    assert.equal(calls[0].customer.email, user.email);

    const storedSub = await Subscription.findById(result.subscription._id);
    const storedPayment = await Payment.findById(result.payment._id);
    assert.equal(storedSub.status, 'pending');
    assert.equal(storedPayment.status, 'pending');
    assert.equal(storedPayment.planSnapshot.price, employerPlan.price);
    assert.equal(storedPayment.planSnapshot.targetRole, storedSub.planSnapshot.targetRole);
    assert.equal(storedPayment.planSnapshot.currency, storedSub.planSnapshot.currency);
    assert.deepEqual(storedPayment.planSnapshot.features, storedSub.planSnapshot.features);
    assert.equal(storedPayment.planSnapshot.aiCredits, storedSub.planSnapshot.aiCredits);

    await assert.rejects(
      () =>
        Payment.updateOne(
          { _id: storedPayment._id },
          { $set: { 'planSnapshot.price': employerPlan.price + 1 } }
        ),
      /planSnapshot is immutable/
    );
    assert.equal((await Payment.findById(storedPayment._id)).planSnapshot.price, employerPlan.price);
  });

    describe('F3: server-side payment verification and settlement', () => {
      it('validates by val_id, verifies snapshots and activates once', async () => {
        const user = await makeUser();
        const transactionId = 'HF_TEST_VALID_01';
        await createPendingCheckout(user, transactionId);
        let valIdCalls = 0;

        const result = await paymentService.verifyAndSettle({
          transactionId,
          valId: 'VAL_TEST_01',
          gatewayClient: {
            async validateByValId(valId) {
              valIdCalls += 1;
              assert.equal(valId, 'VAL_TEST_01');
              return gatewayValidation({ tranId: transactionId, status: 'VALID' });
            },
          },
        });

        assert.equal(result.status, 'paid');
        assert.equal(result.payment.status, 'paid');
        assert.ok(result.payment.verifiedAt);
        assert.equal(result.subscription.status, 'active');
        assert.equal(valIdCalls, 1);
        assert.equal((await User.findById(user._id)).aiCredits, employerPlan.aiCredits);

        const storedPayment = await Payment.findOne({ transactionId });
        assert.equal(storedPayment.providerTransactionId, transactionId);
        assert.equal(storedPayment.validationId, 'VAL_TEST_01');
      });

      it('rejects invalid gateway status and leaves the subscription pending', async () => {
        const user = await makeUser();
        const transactionId = 'HF_TEST_INVALID_01';
        await createPendingCheckout(user, transactionId);

        await assert.rejects(
          () =>
            paymentService.verifyAndSettle({
              transactionId,
              gatewayClient: {
                async validateByTranId() {
                  return gatewayValidation({ tranId: transactionId, status: 'FAILED' });
                },
              },
            }),
          (err) => err.statusCode === 400
        );

        const payment = await Payment.findOne({ transactionId });
        assert.equal(payment.status, 'failed');
        assert.equal((await Subscription.findById(payment.subscription)).status, 'pending');
      });

      it('rejects gateway amount mismatch', async () => {
        const user = await makeUser();
        const transactionId = 'HF_TEST_AMOUNT_01';
        await createPendingCheckout(user, transactionId);

        await assert.rejects(
          () =>
            paymentService.verifyAndSettle({
              transactionId,
              gatewayClient: {
                async validateByTranId() {
                  return gatewayValidation({
                    tranId: transactionId,
                    amount: employerPlan.price + 1,
                    currencyAmount: employerPlan.price + 1,
                  });
                },
              },
            }),
          /amount does not match/
        );

        assert.equal((await Payment.findOne({ transactionId })).status, 'failed');
      });

      it('rejects gateway currency mismatch', async () => {
        const user = await makeUser();
        const transactionId = 'HF_TEST_CURRENCY_01';
        await createPendingCheckout(user, transactionId);

        await assert.rejects(
          () =>
            paymentService.verifyAndSettle({
              transactionId,
              gatewayClient: {
                async validateByTranId() {
                  return gatewayValidation({
                    tranId: transactionId,
                    currency: 'USD',
                    currencyType: 'USD',
                  });
                },
              },
            }),
          /currency does not match/
        );

        assert.equal((await Payment.findOne({ transactionId })).status, 'failed');
      });

      it('rejects a gateway transaction ID that does not match the Payment record', async () => {
        const user = await makeUser();
        const transactionId = 'HF_TEST_WRONG_TXN';
        await createPendingCheckout(user, transactionId);

        await assert.rejects(
          () =>
            paymentService.verifyAndSettle({
              transactionId,
              gatewayClient: {
                async validateByTranId() {
                  return gatewayValidation({ tranId: 'HF_TEST_OTHER_TXN' });
                },
              },
            }),
          /transaction ID does not match/
        );

        assert.equal((await Payment.findOne({ transactionId })).status, 'failed');
      });

      it('rejects unknown or risky payment risk levels', async () => {
        const user = await makeUser();
        const transactionId = 'HF_TEST_RISKY_01';
        await createPendingCheckout(user, transactionId);

        for (const riskLevel of [null, 1]) {
          const current = await Payment.findOne({ transactionId });
          if (current.status === 'failed') {
            await Payment.updateOne({ _id: current._id }, { $set: { status: 'pending', failureReason: '' } });
          }
          await assert.rejects(
            () =>
              paymentService.verifyAndSettle({
                transactionId,
                gatewayClient: {
                  async validateByTranId() {
                    return gatewayValidation({ tranId: transactionId, riskLevel });
                  },
                },
              }),
            /risk level/
          );
        }

        assert.equal((await Payment.findOne({ transactionId })).status, 'failed');
      });

      it('marks a gateway-paid expired checkout for reconciliation without activation', async () => {
        const user = await makeUser();
        const transactionId = 'HF_TEST_EXPIRED_01';
        const checkout = await createPendingCheckout(user, transactionId);
        await Subscription.collection.updateOne(
          { _id: checkout.subscription._id },
          { $set: { createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } }
        );

        const result = await paymentService.verifyAndSettle({
          transactionId,
          gatewayClient: {
            async validateByTranId() {
              return gatewayValidation({ tranId: transactionId });
            },
          },
        });

        assert.equal(result.status, 'expired_reconciliation');
        assert.equal(result.payment.status, 'paid');
        assert.ok(result.payment.verifiedAt);
        assert.equal((await Subscription.findById(checkout.subscription._id)).status, 'pending');
        assert.equal((await User.findById(user._id)).aiCredits, 0);
      });

      it('settles duplicate verification attempts idempotently and allocates credits once', async () => {
        const user = await makeUser();
        const transactionId = 'HF_TEST_DUP_SETTLE';
        await createPendingCheckout(user, transactionId);
        let validationCalls = 0;
        const gatewayClient = {
          async validateByTranId() {
            validationCalls += 1;
            return gatewayValidation({ tranId: transactionId });
          },
        };

        const first = await paymentService.verifyAndSettle({ transactionId, gatewayClient });
        const second = await paymentService.verifyAndSettle({ transactionId, gatewayClient });

        assert.equal(first.status, 'paid');
        assert.equal(second.status, 'already_processed');
        assert.equal(validationCalls, 1);
        assert.equal((await User.findById(user._id)).aiCredits, employerPlan.aiCredits);
        assert.equal((await Subscription.findById(first.subscription._id)).status, 'active');
      });

      it('rejects payment ownership mismatch before gateway validation', async () => {
        const user = await makeUser();
        const otherUser = await makeUser();
        const transactionId = 'HF_TEST_OWNER_01';
        const checkout = await createPendingCheckout(user, transactionId);
        await Payment.updateOne(
          { transactionId },
          { $set: { user: otherUser._id } }
        );

        await assert.rejects(
          () =>
            paymentService.verifyAndSettle({
              transactionId,
              gatewayClient: {
                async validateByTranId() {
                  throw new Error('gateway must not be called');
                },
              },
            }),
          /ownership/
        );

        assert.equal((await Subscription.findById(checkout.subscription._id)).status, 'pending');
      });
    });

  it('marks the payment failed and releases the checkout on gateway failure', async () => {
    const user = await makeUser();
    await assert.rejects(
      () =>
        paymentService.createCheckout({
          user,
          planId: employerPlan._id,
          transactionId: 'HF_TEST_PAYMENT_02',
          gatewayClient: {
            async initiateSession() {
              const err = new Error('gateway unavailable');
              err.statusCode = 503;
              throw err;
            },
          },
        }),
      (err) => err.statusCode === 503
    );

    const payment = await Payment.findOne({ transactionId: 'HF_TEST_PAYMENT_02' });
    assert.equal(payment.status, 'failed');
    assert.equal(payment.failureReason, 'Gateway initiation failed');
    const subscription = await Subscription.findById(payment.subscription);
    assert.equal(subscription.status, 'cancelled');

    const retry = await paymentService.createCheckout({
      user,
      planId: employerPlan._id,
      transactionId: 'HF_TEST_PAYMENT_03',
      gatewayClient: {
        async initiateSession() {
          return {
            gatewayPageUrl: 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=RETRY',
            sessionKey: 'RETRY',
          };
        },
      },
    });
    assert.equal(retry.payment.status, 'pending');
  });

  it('preserves a failed payment and pending checkout when cancellation fails, then reconciles safely', async () => {
    const user = await makeUser();
    const gatewayError = Object.assign(new Error('gateway unavailable'), { statusCode: 503 });
    await assert.rejects(
      () =>
        paymentService.createCheckout({
          user,
          planId: employerPlan._id,
          transactionId: 'HF_TEST_PAYMENT_CLEANUP',
          gatewayClient: {
            async initiateSession() {
              throw gatewayError;
            },
          },
          cancelSubscriptionImpl: async () => {
            throw new Error('database unavailable');
          },
        }),
      (err) => err === gatewayError
    );

    const failed = await Payment.findOne({ transactionId: 'HF_TEST_PAYMENT_CLEANUP' });
    assert.equal(failed.status, 'failed');
    assert.equal(failed.cleanupRequired, true);
    assert.ok(failed.cleanupAttemptedAt);
    const pending = await Subscription.findById(failed.subscription);
    assert.equal(pending.status, 'pending');

    const reconciliation = await paymentService.reconcileFailedCheckout({ paymentId: failed._id });
    assert.equal(reconciliation.reconciled, true);
    assert.equal(reconciliation.status, 'cancelled');
    assert.equal((await Subscription.findById(failed.subscription)).status, 'cancelled');
    assert.equal((await Payment.findById(failed._id)).cleanupRequired, false);

    const retry = await paymentService.createCheckout({
      user,
      planId: employerPlan._id,
      transactionId: 'HF_TEST_PAYMENT_RETRY',
      gatewayClient: {
        async initiateSession() {
          return {
            gatewayPageUrl: 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=RETRY',
            sessionKey: 'RETRY',
          };
        },
      },
    });
    assert.equal(retry.payment.status, 'pending');
    assert.equal((await Subscription.find({ user: user._id, status: 'active' })).length, 0);
  });

  it('allows only one concurrent duplicate checkout for the same user', async () => {
    const user = await makeUser();
    const gatewayClient = {
      async initiateSession() {
        return {
          gatewayPageUrl: 'https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=DUPLICATE',
          sessionKey: 'DUPLICATE',
        };
      },
    };

    const attempts = await Promise.allSettled([
      paymentService.createCheckout({
        user,
        planId: employerPlan._id,
        transactionId: 'HF_TEST_DUPLICATE_01',
        gatewayClient,
      }),
      paymentService.createCheckout({
        user,
        planId: employerPlan._id,
        transactionId: 'HF_TEST_DUPLICATE_02',
        gatewayClient,
      }),
    ]);

    assert.equal(attempts.filter((item) => item.status === 'fulfilled').length, 1);
    assert.equal(attempts.filter((item) => item.status === 'rejected').length, 1);
    assert.equal((await Subscription.find({ user: user._id, status: { $in: ['pending', 'active'] } })).length, 1);
    assert.equal((await Payment.find({ user: user._id })).length, 1);
  });

  it('returns only the necessary checkout summary fields', () => {
    const response = buildCheckoutResponse({
      gatewayPageUrl: 'https://sandbox.sslcommerz.com/gateway',
      sessionKey: 'SESSION',
      subscription: {
        _id: 'subscription-id',
        status: 'pending',
        plan: {
          id: 'plan-id',
          name: 'Employer Pro',
          slug: 'employer-pro',
          price: 999,
          currency: 'BDT',
        },
        planSnapshot: { targetRole: 'employer', features: ['advanced_insights'] },
        creditPeriodKey: 'internal-period-key',
      },
      payment: {
        _id: 'payment-id',
        transactionId: 'HF_TEST_RESPONSE',
        amount: 999,
        currency: 'BDT',
        status: 'pending',
      },
    });

    assert.deepEqual(Object.keys(response.subscription).sort(), ['id', 'plan', 'status']);
    assert.deepEqual(Object.keys(response.subscription.plan).sort(), ['currency', 'id', 'name', 'price', 'slug']);
    assert.deepEqual(Object.keys(response.payment).sort(), ['amount', 'currency', 'id', 'status', 'transactionId']);
    assert.equal(response.subscription.creditPeriodKey, undefined);
    assert.equal(response.subscription.planSnapshot, undefined);
  });
});
