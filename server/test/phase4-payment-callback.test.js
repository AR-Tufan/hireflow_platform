import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import { verifyIpnSignature } from '../src/config/sslcommerz.js';
import { errorHandler } from '../src/middleware/error.js';
import { createPaymentController } from '../src/controllers/payment.controller.js';

let mongod;
let User;
let Subscription;
let Payment;
let planService;
let paymentService;
let employerPlan;
let userCounter = 0;

const STORE_PASSWORD = 'callback_test_password';

function gatewayValidation(transactionId, overrides = {}) {
  return {
    status: 'VALIDATED',
    tranId: transactionId,
    valId: 'VAL_TEST_CALLBACK',
    amount: employerPlan.price,
    currency: 'BDT',
    currencyAmount: employerPlan.price,
    currencyType: 'BDT',
    riskLevel: 0,
    ...overrides,
  };
}

function signedIpnPayload(transactionId, status = 'VALIDATED', valId = 'VAL_TEST_CALLBACK') {
  const payload = {
    tran_id: transactionId,
    val_id: valId,
    amount: String(employerPlan.price),
    currency: 'BDT',
    status,
  };
  const verifyKey = Object.keys(payload).join(',');
  payload.verify_key = verifyKey;
  const md5Password = crypto.createHash('md5').update(STORE_PASSWORD, 'utf8').digest('hex');
  const sha256Password = crypto.createHash('sha256').update(STORE_PASSWORD, 'utf8').digest('hex');
  const sorted = [...Object.keys(payload).filter((key) => key !== 'verify_key'), 'store_passwd'].sort();
  const signString = (passwordHash) =>
    sorted.map((key) => `${key}=${key === 'store_passwd' ? passwordHash : payload[key]}`).join('&');
  payload.verify_sign = crypto.createHash('md5').update(signString(md5Password), 'utf8').digest('hex');
  payload.verify_sign_sha2 = crypto
    .createHash('sha256')
    .update(signString(sha256Password), 'utf8')
    .digest('hex');
  return payload;
}

async function makeUser() {
  userCounter += 1;
  return User.create({
    name: `Callback User ${userCounter}`,
    email: `callback-${userCounter}@test.com`,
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

function buildCallbackApp({ gatewayClient, user }) {
  const controller = createPaymentController({ gatewayClient });
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.get('/success', controller.sslcommerzSuccess);
  app.get('/fail', controller.sslcommerzFail);
  app.get('/cancel', controller.sslcommerzCancel);
  app.post('/success', controller.sslcommerzSuccess);
  app.post('/fail', controller.sslcommerzFail);
  app.post('/cancel', controller.sslcommerzCancel);
  app.post('/ipn', controller.sslcommerzIpn);
  app.get('/status', (req, res, next) => {
    req.user = user;
    next();
  }, controller.getPaymentStatus);
  app.use(errorHandler);
  return app;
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

describe('F4: SSLCommerz callback integration', () => {
  it('settles a valid success callback server-side and ignores browser status', async () => {
    const user = await makeUser();
    const transactionId = 'HF_CALLBACK_VALID';
    await createPendingCheckout(user, transactionId);
    let validationCalls = 0;
    const app = buildCallbackApp({
      user,
      gatewayClient: {
        async validateByValId(valId) {
          validationCalls += 1;
          assert.equal(valId, 'VAL_TEST_CALLBACK');
          return gatewayValidation(transactionId);
        },
        async validateByTranId(tranId) {
          validationCalls += 1;
          assert.equal(tranId, transactionId);
          return gatewayValidation(transactionId);
        },
      },
    });

    const response = await request(app)
      .post('/success')
      .type('form')
      .send({ tran_id: transactionId, val_id: 'VAL_TEST_CALLBACK', status: 'FAIL' });

    assert.equal(response.status, 302);
    assert.equal(response.headers.location, 'http://localhost:5173/payment/success');
    assert.equal(validationCalls, 1);
    assert.equal((await Payment.findOne({ transactionId })).status, 'paid');
    assert.equal((await Subscription.findOne({ user: user._id })).status, 'active');
    assert.equal((await User.findById(user._id)).aiCredits, employerPlan.aiCredits);

    const duplicate = await request(app)
      .post('/success')
      .type('form')
      .send({ tran_id: transactionId, val_id: 'VAL_TEST_CALLBACK', status: 'FAIL' });
    assert.equal(duplicate.status, 302);
    assert.equal(validationCalls, 1);
    assert.equal((await User.findById(user._id)).aiCredits, employerPlan.aiCredits);
  });

  it('rejects invalid success callbacks and amount mismatch without activation', async () => {
    const user = await makeUser();
    const transactionId = 'HF_CALLBACK_INVALID';
    await createPendingCheckout(user, transactionId);
    const app = buildCallbackApp({
      user,
      gatewayClient: {
        async validateByTranId() {
          return gatewayValidation(transactionId, {
            amount: employerPlan.price + 1,
            currencyAmount: employerPlan.price + 1,
          });
        },
      },
    });

    const response = await request(app).get('/success').query({ tran_id: transactionId });
    assert.equal(response.status, 400);
    assert.equal((await Payment.findOne({ transactionId })).status, 'failed');
    assert.equal((await Subscription.findOne({ user: user._id })).status, 'pending');
    assert.equal((await User.findById(user._id)).aiCredits, 0);
  });

  it('redirects failed and cancelled browser callbacks without mutating payment state', async () => {
    const failedUser = await makeUser();
    const failedId = 'HF_CALLBACK_FAILED';
    await createPendingCheckout(failedUser, failedId);
    const cancelledUser = await makeUser();
    const cancelledId = 'HF_CALLBACK_CANCELLED';
    await createPendingCheckout(cancelledUser, cancelledId);
    const app = buildCallbackApp({ user: failedUser, gatewayClient: {} });

    const failed = await request(app)
      .get('/fail')
      .query({ tran_id: failedId, status: 'VALID' });
    assert.equal(failed.status, 302);
    assert.equal(failed.headers.location, 'http://localhost:5173/payment/fail');
    assert.equal((await Payment.findOne({ transactionId: failedId })).status, 'pending');
    assert.equal((await Subscription.findOne({ user: failedUser._id })).status, 'pending');

    const cancelled = await request(app)
      .get('/cancel')
      .query({ tran_id: cancelledId, status: 'VALID' });
    assert.equal(cancelled.status, 302);
    assert.equal(cancelled.headers.location, 'http://localhost:5173/payment/cancel');
    assert.equal((await Payment.findOne({ transactionId: cancelledId })).status, 'pending');
    assert.equal((await Subscription.findOne({ user: cancelledUser._id })).status, 'pending');
  });

  it('accepts valid signed IPNs, rejects invalid signatures and remains idempotent', async () => {
    const user = await makeUser();
    const transactionId = 'HF_CALLBACK_IPN';
    await createPendingCheckout(user, transactionId);
    let validationCalls = 0;
    const gatewayClient = {
      verifySignature(payload) {
        return verifyIpnSignature(payload, STORE_PASSWORD);
      },
      async validateByTranId(tranId) {
        validationCalls += 1;
        assert.equal(tranId, transactionId);
        return gatewayValidation(transactionId, { valId: 'VAL_TEST_IPN' });
      },
      async validateByValId(valId) {
        validationCalls += 1;
        assert.equal(valId, 'VAL_TEST_IPN');
        return gatewayValidation(transactionId, { valId: 'VAL_TEST_IPN' });
      },
    };
    const app = buildCallbackApp({ user, gatewayClient });
    const payload = signedIpnPayload(transactionId, 'VALIDATED', 'VAL_TEST_IPN');

    const valid = await request(app).post('/ipn').type('form').send(payload);
    assert.equal(valid.status, 200);
    assert.equal(valid.body.data.acknowledged, true);
    assert.equal(validationCalls, 1);
    assert.equal((await Payment.findOne({ transactionId })).status, 'paid');

    const duplicate = await request(app).post('/ipn').type('form').send(payload);
    assert.equal(duplicate.status, 200, JSON.stringify(duplicate.body));
    assert.equal(duplicate.body.data.acknowledged, true);
    assert.equal(validationCalls, 1);
    assert.equal((await User.findById(user._id)).aiCredits, employerPlan.aiCredits);

    const invalid = await request(app)
      .post('/ipn')
      .type('form')
      .send({ ...payload, verify_sign: '0'.repeat(32), verify_sign_sha2: undefined });
    assert.equal(invalid.status, 200);
    assert.equal(invalid.body.data.acknowledged, false);
    assert.equal((await Payment.findOne({ transactionId })).status, 'paid');
  });

  it('marks signed failed and cancelled IPNs without activation', async () => {
    const failedUser = await makeUser();
    const failedId = 'HF_CALLBACK_IPN_FAILED';
    await createPendingCheckout(failedUser, failedId);
    const cancelledUser = await makeUser();
    const cancelledId = 'HF_CALLBACK_IPN_CANCELLED';
    await createPendingCheckout(cancelledUser, cancelledId);
    const gatewayClient = {
      verifySignature(payload) {
        return verifyIpnSignature(payload, STORE_PASSWORD);
      },
    };
    const app = buildCallbackApp({ user: failedUser, gatewayClient });

    const failed = await request(app)
      .post('/ipn')
      .type('form')
      .send(signedIpnPayload(failedId, 'FAILED', 'VAL_TEST_IPN_FAILED'));
    assert.equal(failed.status, 200);
    assert.equal(failed.body.data.acknowledged, true);
    assert.equal((await Payment.findOne({ transactionId: failedId })).status, 'failed');
    assert.equal((await Subscription.findOne({ user: failedUser._id })).status, 'pending');

    const cancelled = await request(app)
      .post('/ipn')
      .type('form')
      .send(signedIpnPayload(cancelledId, 'CANCELLED', 'VAL_TEST_IPN_CANCELLED'));
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.data.acknowledged, true);
    assert.equal((await Payment.findOne({ transactionId: cancelledId })).status, 'cancelled');
    assert.equal((await Subscription.findOne({ user: cancelledUser._id })).status, 'pending');
  });

  it('rejects unknown IPN transactions and mismatched gateway amounts safely', async () => {
    const unknownApp = buildCallbackApp({
      user: await makeUser(),
      gatewayClient: {
        verifySignature(payload) {
          return verifyIpnSignature(payload, STORE_PASSWORD);
        },
      },
    });
    const unknown = await request(unknownApp)
      .post('/ipn')
      .type('form')
      .send(signedIpnPayload('HF_CALLBACK_UNKNOWN'));
    assert.equal(unknown.status, 200);
    assert.equal(unknown.body.data.acknowledged, false);

    const user = await makeUser();
    const transactionId = 'HF_CALLBACK_IPN_MISMATCH';
    await createPendingCheckout(user, transactionId);
    const mismatchApp = buildCallbackApp({
      user,
      gatewayClient: {
        verifySignature(payload) {
          return verifyIpnSignature(payload, STORE_PASSWORD);
        },
        async validateByTranId() {
          return gatewayValidation(transactionId, {
            amount: employerPlan.price + 1,
            currencyAmount: employerPlan.price + 1,
          });
        },
        async validateByValId() {
          return gatewayValidation(transactionId, {
            valId: 'VAL_TEST_IPN_MISMATCH',
            amount: employerPlan.price + 1,
            currencyAmount: employerPlan.price + 1,
          });
        },
      },
    });
    const mismatch = await request(mismatchApp)
      .post('/ipn')
      .type('form')
      .send(signedIpnPayload(transactionId, 'VALIDATED', 'VAL_TEST_IPN_MISMATCH'));
    assert.equal(mismatch.status, 200);
    assert.equal(mismatch.body.data.acknowledged, false);
    assert.equal((await Payment.findOne({ transactionId })).status, 'failed');
    assert.equal((await Subscription.findOne({ user: user._id })).status, 'pending');
  });

  it('returns actual authenticated payment status without internal fields', async () => {
    const user = await makeUser();
    const transactionId = 'HF_CALLBACK_STATUS';
    await createPendingCheckout(user, transactionId);
    const app = buildCallbackApp({
      user,
      gatewayClient: {
        async validateByTranId() {
          return gatewayValidation(transactionId, { valId: undefined });
        },
      },
    });

    const pending = await request(app).get('/status');
    assert.equal(pending.status, 200);
    assert.deepEqual(pending.body.data, {
      status: 'pending',
      verifiedAt: null,
      subscriptionStatus: 'pending',
    });

    await request(app).get('/success').query({ tran_id: transactionId });
    const paid = await request(app).get('/status');
    assert.equal(paid.status, 200);
    assert.equal(paid.body.data.status, 'paid');
    assert.equal(paid.body.data.subscriptionStatus, 'active');
    assert.ok(paid.body.data.verifiedAt);
    assert.equal(paid.body.data.creditPeriodKey, undefined);
  });
});
