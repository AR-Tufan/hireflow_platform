import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const STORE_PASSWORD = 'premium_features_test_password';

let mongod;
let app;
let User;
let Company;
let Job;
let Application;
let Interview;
let Subscription;
let Payment;
let CreditTransaction;
let planService;
let paymentService;
let paymentController;
let authMiddleware;
let errorMiddleware;
let verifyIpnSignature;

let employerProPlan;
let seekerProPlan;
let tokens = {};
let ids = {};
let gatewayValidations = new Map();
let validationCalls = 0;
let gatewayOverrides = new Map();
let transactionCounter = 0;

function auth(token) {
  return `Bearer ${token}`;
}

function gatewayValidation(transactionId, overrides = {}) {
  const payment = gatewayValidations.get(transactionId) || { amount: 999, currency: 'BDT' };
  const valId = `VAL_${transactionId}`;
  return {
    status: 'VALIDATED',
    tranId: transactionId,
    valId,
    amount: payment.amount,
    currency: payment.currency,
    currencyAmount: payment.amount,
    currencyType: payment.currency,
    riskLevel: 0,
    ...overrides,
    ...(gatewayOverrides.get(transactionId) || {}),
  };
}

function gatewayClient() {
  return {
    async initiateSession({ transactionId, amount, currency }) {
      gatewayValidations.set(transactionId, { amount, currency });
      return {
        gatewayPageUrl: `https://sandbox.sslcommerz.com/gwprocess/v4/gateway.php?sessionkey=${transactionId}`,
        sessionKey: transactionId,
      };
    },
    async validateByValId(valId) {
      validationCalls += 1;
      const transactionId = String(valId || '').replace(/^VAL_/, '');
      return gatewayValidation(transactionId);
    },
    async validateByTranId(transactionId) {
      validationCalls += 1;
      return gatewayValidation(transactionId);
    },
    verifySignature(payload) {
      return verifyIpnSignature(payload, STORE_PASSWORD);
    },
  };
}

function signedIpnPayload(transactionId, status = 'VALIDATED') {
  const payload = {
    tran_id: transactionId,
    val_id: `VAL_${transactionId}`,
    amount: String(gatewayValidations.get(transactionId)?.amount || 0),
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

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGO_URI = mongod.getUri();
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'premium-features-test-secret';
  process.env.BACKEND_URL = 'http://localhost:5000';
  process.env.CLIENT_URL = 'http://localhost:5173';
  process.env.FRONTEND_URL = 'http://localhost:5173';
  process.env.SSLCOMMERZ_STORE_ID = 'teststore';
  process.env.SSLCOMMERZ_STORE_PASSWORD = STORE_PASSWORD;
  process.env.SSLCOMMERZ_IS_LIVE = 'false';

  await mongoose.connect(process.env.MONGO_URI);

  const modules = await Promise.all([
    import('../src/models/User.js'),
    import('../src/models/Company.js'),
    import('../src/models/Job.js'),
    import('../src/models/Application.js'),
    import('../src/models/Interview.js'),
    import('../src/models/Subscription.js'),
    import('../src/models/Payment.js'),
    import('../src/models/CreditTransaction.js'),
    import('../src/services/plan.service.js'),
    import('../src/services/payment.service.js'),
    import('../src/controllers/payment.controller.js'),
    import('../src/middleware/auth.js'),
    import('../src/middleware/error.js'),
    import('../src/config/sslcommerz.js'),
    import('../src/routes/user.routes.js'),
    import('../src/routes/subscription.routes.js'),
  ]);
  User = modules[0].default;
  Company = modules[1].default;
  Job = modules[2].default;
  Application = modules[3].default;
  Interview = modules[4].default;
  Subscription = modules[5].default;
  Payment = modules[6].default;
  CreditTransaction = modules[7].default;
  planService = modules[8];
  paymentService = modules[9];
  paymentController = modules[10];
  authMiddleware = modules[11];
  errorMiddleware = modules[12];
  ({ verifyIpnSignature } = modules[13]);
  const userRoutes = modules[14].default;
  const subscriptionRoutes = modules[15].default;

  await planService.ensureDefaultPlans();
  employerProPlan = await planService.getPlanBySlug('employer-pro', 'employer');
  seekerProPlan = await planService.getPlanBySlug('seeker-pro', 'seeker');

  const [admin, employer, seeker, otherSeeker, invalidSeeker] = await User.create([
    { name: 'Premium Admin', email: 'admin@premium.test', password: 'password123', role: 'admin', verificationStatus: 'verified' },
    { name: 'Premium Employer', email: 'employer@premium.test', password: 'password123', role: 'employer', verificationStatus: 'verified' },
    { name: 'Premium Seeker', email: 'seeker@premium.test', password: 'password123', role: 'seeker' },
    { name: 'Other Seeker', email: 'other-seeker@premium.test', password: 'password123', role: 'seeker' },
    { name: 'Invalid Payment Seeker', email: 'invalid-seeker@premium.test', password: 'password123', role: 'seeker' },
  ]);
  ids = { admin, employer, seeker, otherSeeker, invalidSeeker };
  for (const [key, user] of Object.entries(ids)) {
    tokens[key] = authMiddleware.signToken(user);
  }

  const company = await Company.create({ name: 'Analytics Labs', owner: employer._id });
  await User.updateOne({ _id: employer._id }, { $set: { company: company._id } });
  ids.company = company;

  const job = await Job.create({
    title: 'Senior MERN Engineer',
    company: company._id,
    companyName: company.name,
    postedBy: employer._id,
    status: 'Active',
    skills: ['React', 'Node.js', 'MongoDB'],
  });
  ids.job = job;

  const [application1, application2] = await Application.create([
    {
      job: job._id,
      company: company._id,
      employer: employer._id,
      applicant: seeker._id,
      status: 'Shortlisted',
      matchScore: 82,
    },
    {
      job: job._id,
      company: company._id,
      employer: employer._id,
      applicant: otherSeeker._id,
      status: 'Pending',
      matchScore: 54,
    },
  ]);
  ids.applications = [application1, application2];

  await Interview.create({
    application: application1._id,
    job: job._id,
    applicant: seeker._id,
    employer: employer._id,
    dateTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
    status: 'Upcoming',
  });

  const client = gatewayClient();
  const controller = paymentController.createPaymentController({ gatewayClient: client });

  app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  app.post('/api/payments/checkout', authMiddleware.protect, async (req, res, next) => {
    try {
      transactionCounter += 1;
      const transactionId = `HF_PREMIUM_TEST_${transactionCounter}`;
      const result = await paymentService.createCheckout({
        user: req.user,
        planId: req.body.planId,
        gatewayClient: client,
        transactionId,
      });
      return res.status(200).json({
        data: paymentController.buildCheckoutResponse(result),
      });
    } catch (err) {
      return next(err);
    }
  });
  app.get('/api/payments/status', authMiddleware.protect, controller.getPaymentStatus);
  app.get('/api/payments/sslcommerz/success', controller.sslcommerzSuccess);
  app.post('/api/payments/sslcommerz/success', controller.sslcommerzSuccess);
  app.post('/api/payments/sslcommerz/ipn', controller.sslcommerzIpn);
  app.use('/api/users', userRoutes);
  app.use('/api/subscriptions', subscriptionRoutes);
  app.use(errorMiddleware.errorHandler);
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

async function checkout(userKey, plan) {
  const response = await request(app)
    .post('/api/payments/checkout')
    .set('Authorization', auth(tokens[userKey]))
    .send({ planId: String(plan._id) });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data;
}

async function settleSuccess(transactionId) {
  return request(app)
    .post('/api/payments/sslcommerz/success')
    .type('form')
    .send({
      tran_id: transactionId,
      val_id: `VAL_${transactionId}`,
      status: 'FAIL', // Browser-supplied status must never be trusted.
    });
}

describe('Premium features: activation, gating, real data and lifecycle', () => {
  let employerCheckout;
  let seekerCheckout;

  it('1. Free users cannot access the new premium features, while free stats work', async () => {
    const employerAnalytics = await request(app)
      .get('/api/users/me/employer-analytics')
      .set('Authorization', auth(tokens.employer));
    assert.equal(employerAnalytics.status, 403);
    assert.match(employerAnalytics.body.message, /hiring_analytics/);

    const employerStats = await request(app)
      .get('/api/users/me/employer-stats')
      .set('Authorization', auth(tokens.employer));
    assert.equal(employerStats.status, 200);
    assert.equal(employerStats.body.data.totalApplicants, 2);

    const seekerAnalytics = await request(app)
      .get('/api/users/me/seeker-analytics')
      .set('Authorization', auth(tokens.seeker));
    assert.equal(seekerAnalytics.status, 403);
    assert.match(seekerAnalytics.body.message, /application_analytics/);

    const seekerStats = await request(app)
      .get('/api/users/me/stats')
      .set('Authorization', auth(tokens.seeker));
    assert.equal(seekerStats.status, 200);
    assert.equal(seekerStats.body.data.totalApplications, 1);
  });

  it('2. Checkout creates pending records; frontend-only success cannot activate access', async () => {
    employerCheckout = await checkout('employer', employerProPlan);
    assert.equal(employerCheckout.subscription.status, 'pending');
    assert.equal(employerCheckout.payment.status, 'pending');
    assert.equal(employerCheckout.payment.amount, employerProPlan.price);

    const clientRedirect = await request(app)
      .get('/api/payments/status')
      .query({ status: 'VALID', amount: String(employerProPlan.price), val_id: 'FORGED' })
      .set('Authorization', auth(tokens.employer));
    assert.equal(clientRedirect.status, 200);
    assert.equal(clientRedirect.body.data.status, 'pending');
    assert.equal(clientRedirect.body.data.subscriptionStatus, 'pending');

    const access = await request(app)
      .get('/api/subscriptions/access')
      .set('Authorization', auth(tokens.employer));
    assert.equal(access.status, 200);
    assert.equal(access.body.data.isPremium, false);
    assert.deepEqual(access.body.data.premiumFeatures, []);

    const analytics = await request(app)
      .get('/api/users/me/employer-analytics')
      .set('Authorization', auth(tokens.employer));
    assert.equal(analytics.status, 403);
    assert.equal(validationCalls, 0);
  });

  it('3. Server-verified employer payment activates Hiring Analytics with real data', async () => {
    const transactionId = employerCheckout.payment.transactionId;
    const settled = await settleSuccess(transactionId);
    assert.equal(settled.status, 302);
    assert.equal(settled.headers.location, 'http://localhost:5173/payment/success');
    assert.equal(validationCalls, 1);

    const status = await request(app)
      .get('/api/payments/status')
      .set('Authorization', auth(tokens.employer));
    assert.equal(status.body.data.status, 'paid');
    assert.equal(status.body.data.subscriptionStatus, 'active');

    const access = await request(app)
      .get('/api/subscriptions/access')
      .set('Authorization', auth(tokens.employer));
    assert.equal(access.status, 200);
    assert.equal(access.body.data.isPremium, true);
    assert.ok(access.body.data.premiumFeatures.includes('hiring_analytics'));
    assert.ok(!access.body.data.premiumFeatures.includes('application_analytics'));
    assert.equal(access.body.data.aiCredits, employerProPlan.aiCredits);

    const analytics = await request(app)
      .get('/api/users/me/employer-analytics')
      .set('Authorization', auth(tokens.employer));
    assert.equal(analytics.status, 200, JSON.stringify(analytics.body));
    const data = analytics.body.data;
    assert.equal(data.summary.totalJobs, 1);
    assert.equal(data.summary.activeJobs, 1);
    assert.equal(data.summary.totalApplications, 2);
    assert.equal(data.summary.totalInterviews, 1);
    assert.equal(data.summary.upcomingInterviews, 1);
    assert.equal(data.summary.averageMatchScore, 68);
    assert.equal(data.pipeline.pending, 1);
    assert.equal(data.pipeline.shortlisted, 1);
    assert.equal(data.conversion.shortlistRate, 50);
    assert.equal(data.weeklyTrend.length, 6);
    assert.equal(data.topJobs.length, 1);
    assert.equal(data.topJobs[0].title, 'Senior MERN Engineer');
    assert.equal(data.topJobs[0].totalApplications, 2);
    assert.equal(data.recentApplications.length, 2);

    // A subscribed employer still has no seeker entitlements.
    const seekerFeature = await request(app)
      .get('/api/users/me/seeker-analytics')
      .set('Authorization', auth(tokens.employer));
    assert.equal(seekerFeature.status, 403);
  });

  it('4. Duplicate success callbacks and signed IPNs never double-allocate credits', async () => {
    const transactionId = employerCheckout.payment.transactionId;
    const callsBefore = validationCalls;

    const duplicate = await settleSuccess(transactionId);
    assert.equal(duplicate.status, 302);
    assert.equal(validationCalls, callsBefore);

    const ipn = await request(app)
      .post('/api/payments/sslcommerz/ipn')
      .type('form')
      .send(signedIpnPayload(transactionId));
    assert.equal(ipn.status, 200);
    assert.equal(ipn.body.data.acknowledged, true);
    assert.equal(validationCalls, callsBefore);

    const subscriptions = await Subscription.find({ user: ids.employer._id, status: 'active' });
    assert.equal(subscriptions.length, 1);
    assert.equal((await User.findById(ids.employer._id)).aiCredits, employerProPlan.aiCredits);

    const creditEntries = await CreditTransaction.find({
      user: ids.employer._id,
      type: 'credit',
      state: 'applied',
    });
    assert.equal(creditEntries.length, 1);
    assert.equal(creditEntries[0].amount, employerProPlan.aiCredits);
  });

  it('5. Invalid gateway amount confirms no activation and no access', async () => {
    const checkoutResult = await checkout('invalidSeeker', seekerProPlan);
    const transactionId = checkoutResult.payment.transactionId;
    gatewayOverrides.set(transactionId, {
      amount: seekerProPlan.price + 1,
      currencyAmount: seekerProPlan.price + 1,
    });

    const response = await settleSuccess(transactionId);
    assert.equal(response.status, 400);
    assert.equal((await Payment.findOne({ transactionId })).status, 'failed');
    assert.equal((await Subscription.findById(checkoutResult.subscription.id)).status, 'pending');
    assert.equal((await User.findById(ids.invalidSeeker._id)).aiCredits, 0);

    const access = await request(app)
      .get('/api/subscriptions/access')
      .set('Authorization', auth(tokens.invalidSeeker));
    assert.equal(access.body.data.isPremium, false);

    const analytics = await request(app)
      .get('/api/users/me/seeker-analytics')
      .set('Authorization', auth(tokens.invalidSeeker));
    assert.equal(analytics.status, 403);
  });

  it('6. Server-verified seeker payment activates Application Analytics; admin is exempt', async () => {
    seekerCheckout = await checkout('seeker', seekerProPlan);
    const transactionId = seekerCheckout.payment.transactionId;
    const settled = await settleSuccess(transactionId);
    assert.equal(settled.status, 302);

    const access = await request(app)
      .get('/api/subscriptions/access')
      .set('Authorization', auth(tokens.seeker));
    assert.equal(access.body.data.isPremium, true);
    assert.ok(access.body.data.premiumFeatures.includes('application_analytics'));
    assert.ok(!access.body.data.premiumFeatures.includes('hiring_analytics'));
    assert.equal(access.body.data.aiCredits, seekerProPlan.aiCredits);

    const analytics = await request(app)
      .get('/api/users/me/seeker-analytics')
      .set('Authorization', auth(tokens.seeker));
    assert.equal(analytics.status, 200, JSON.stringify(analytics.body));
    const data = analytics.body.data;
    assert.equal(data.summary.totalApplications, 1);
    assert.equal(data.summary.averageMatchScore, 82);
    assert.equal(data.summary.bestMatchScore, 82);
    assert.equal(data.summary.responseRate, 100);
    assert.equal(data.pipeline.shortlisted, 1);
    assert.equal(data.outcomes.shortlistRate, 100);
    assert.equal(data.weeklyTrend.length, 6);
    assert.equal(data.recentApplications.length, 1);
    assert.equal(data.recentApplications[0].jobTitle, 'Senior MERN Engineer');

    const employerFeature = await request(app)
      .get('/api/users/me/employer-analytics')
      .set('Authorization', auth(tokens.seeker));
    assert.equal(employerFeature.status, 403);

    for (const path of ['/api/users/me/employer-analytics', '/api/users/me/seeker-analytics']) {
      const adminAccess = await request(app).get(path).set('Authorization', auth(tokens.admin));
      assert.equal(adminAccess.status, 200, `${path}: ${JSON.stringify(adminAccess.body)}`);
    }
  });

  it('7. Expired subscription automatically removes premium access and forfeits credits', async () => {
    await Subscription.updateOne(
      { user: ids.employer._id, status: 'active' },
      { $set: { endDate: new Date(Date.now() - 60 * 1000) } }
    );

    const access = await request(app)
      .get('/api/subscriptions/access')
      .set('Authorization', auth(tokens.employer));
    assert.equal(access.status, 200);
    assert.equal(access.body.data.isPremium, false);
    assert.deepEqual(access.body.data.premiumFeatures, []);
    assert.equal(access.body.data.aiCredits, 0);

    const analytics = await request(app)
      .get('/api/users/me/employer-analytics')
      .set('Authorization', auth(tokens.employer));
    assert.equal(analytics.status, 403);
  });

  it('8. Cancelling a subscription immediately removes premium access', async () => {
    const active = await Subscription.findOne({ user: ids.seeker._id, status: 'active' });
    assert.ok(active);

    const cancelled = await request(app)
      .post(`/api/subscriptions/${active._id}/cancel`)
      .set('Authorization', auth(tokens.seeker));
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal(cancelled.body.data.status, 'cancelled');

    const access = await request(app)
      .get('/api/subscriptions/access')
      .set('Authorization', auth(tokens.seeker));
    assert.equal(access.body.data.isPremium, false);
    assert.deepEqual(access.body.data.premiumFeatures, []);
    assert.equal(access.body.data.aiCredits, 0);

    const analytics = await request(app)
      .get('/api/users/me/seeker-analytics')
      .set('Authorization', auth(tokens.seeker));
    assert.equal(analytics.status, 403);
  });

  it('9. Role-mismatched plan checkout is rejected before any payment is created', async () => {
    const paymentsBefore = await Payment.countDocuments();
    const subscriptionsBefore = await Subscription.countDocuments();

    const employerWrongPlan = await request(app)
      .post('/api/payments/checkout')
      .set('Authorization', auth(tokens.employer))
      .send({ planId: String(seekerProPlan._id) });
    assert.equal(employerWrongPlan.status, 403);

    const seekerWrongPlan = await request(app)
      .post('/api/payments/checkout')
      .set('Authorization', auth(tokens.otherSeeker))
      .send({ planId: String(employerProPlan._id) });
    assert.equal(seekerWrongPlan.status, 403);

    assert.equal(await Payment.countDocuments(), paymentsBefore);
    assert.equal(await Subscription.countDocuments(), subscriptionsBefore);
  });
});
