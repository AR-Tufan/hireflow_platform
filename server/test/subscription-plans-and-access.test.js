import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;
let app;
let guardApp;
let User;
let SubscriptionPlan;
let Subscription;
let Company;
let Job;
let AuditLog;
let planService;
let subscriptionService;
let accessService;
let premiumMiddleware;
let rateLimitMiddleware;
let tokens = {};
let ids = {};

const auth = (token) => `Bearer ${token}`;

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGO_URI = mongod.getUri();
  process.env.JWT_SECRET = 'test-secret';
  process.env.NODE_ENV = 'test';

  await mongoose.connect(process.env.MONGO_URI);
  const modules = await Promise.all([
    import('../src/app.js'),
    import('../src/models/User.js'),
    import('../src/models/SubscriptionPlan.js'),
    import('../src/models/Subscription.js'),
    import('../src/models/Company.js'),
    import('../src/models/Job.js'),
    import('../src/models/AuditLog.js'),
    import('../src/services/plan.service.js'),
    import('../src/services/subscription.service.js'),
    import('../src/services/accessControl.service.js'),
    import('../src/middleware/premium.js'),
    import('../src/middleware/rateLimit.js'),
    import('../src/middleware/auth.js'),
    import('../src/middleware/error.js'),
  ]);
  app = modules[0].default;
  User = modules[1].default;
  SubscriptionPlan = modules[2].default;
  Subscription = modules[3].default;
  Company = modules[4].default;
  Job = modules[5].default;
  AuditLog = modules[6].default;
  planService = modules[7];
  subscriptionService = modules[8];
  accessService = modules[9];
  premiumMiddleware = modules[10];
  rateLimitMiddleware = modules[11];
  const { protect } = modules[12];
  const { errorHandler } = modules[13];

  const inserted = await planService.ensureDefaultPlans();
  assert.equal(inserted, 5);

  const [admin, employer, seeker, otherSeeker] = await User.create([
    { name: 'Admin', email: 'admin@sub.test', password: 'password123', role: 'admin', verificationStatus: 'verified' },
    { name: 'Employer', email: 'employer@sub.test', password: 'password123', role: 'employer', verificationStatus: 'verified' },
    { name: 'Seeker', email: 'seeker@sub.test', password: 'password123', role: 'seeker' },
    { name: 'Other Seeker', email: 'other@sub.test', password: 'password123', role: 'seeker' },
  ]);
  ids = { admin, employer, seeker, otherSeeker };
  for (const [key, user] of Object.entries(ids)) {
    tokens[key] = jwt.sign({ id: user._id, role: user.role }, process.env.JWT_SECRET);
  }

  // Minimal Express app to exercise reusable premium guards directly.
  guardApp = express();
  guardApp.get('/active', protect, premiumMiddleware.requireActiveSubscription(), (_req, res) =>
    res.json({ ok: true, cost: _req.aiCreditCost ?? null })
  );
  guardApp.get(
    '/insight',
    protect,
    premiumMiddleware.requirePremiumFeature('advanced_insights'),
    premiumMiddleware.checkAiCredits('advanced_insights'),
    (req, res) => res.json({ ok: true, cost: req.aiCreditCost, balance: req.user.aiCredits })
  );
  guardApp.get('/dynamic-cost', protect, premiumMiddleware.checkAiCredits((req) => 3 * 2), (req, res) =>
    res.json({ ok: true, cost: req.aiCreditCost })
  );
  guardApp.use(errorHandler);
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('DB-driven subscription plans', () => {
  it('seeds role-specific default plans with exact prices and never overwrites admin changes', async () => {
    const plans = await SubscriptionPlan.find().sort({ price: 1 });
    assert.equal(plans.length, 5);
    const bySlug = Object.fromEntries(plans.map((p) => [p.slug, p]));
    assert.equal(bySlug['employer-free'].price, 0);
    assert.equal(bySlug['employer-pro'].price, 999);
    assert.equal(bySlug['employer-business'].price, 2499);
    assert.equal(bySlug['seeker-free'].price, 0);
    assert.equal(bySlug['seeker-pro'].price, 299);

    await planService.updatePlan(bySlug['employer-pro']._id, { price: 1099 });
    const insertedAgain = await planService.ensureDefaultPlans();
    assert.equal(insertedAgain, 0);
    const updated = await SubscriptionPlan.findById(bySlug['employer-pro']._id);
    assert.equal(updated.price, 1099);
    await planService.updatePlan(bySlug['employer-pro']._id, { price: 999 });
  });

  describe('Active job limit enforcement', () => {
    async function createEmployerWithPlan(slug) {
      const counter = Math.floor(Math.random() * 1000000);
      const user = await User.create({
        name: `Limit Employer ${counter}`,
        email: `limit-${counter}@sub.test`,
        password: 'password123',
        role: 'employer',
        verificationStatus: 'verified',
      });
      const company = await Company.create({
        name: `Limit Company ${counter}`,
        owner: user._id,
      });
      await User.updateOne({ _id: user._id }, { $set: { company: company._id } });

      if (slug !== 'employer-free') {
        const plan = await SubscriptionPlan.findOne({ slug, targetRole: 'employer' });
        await Subscription.create({
          user: user._id,
          plan: plan._id,
          userRole: 'employer',
          status: 'active',
          billingCycle: 'monthly',
          planSnapshot: {
            planId: plan._id,
            name: plan.name,
            slug: plan.slug,
            targetRole: plan.targetRole,
            price: plan.price,
            currency: plan.currency,
            billingCycle: plan.billingCycle,
            features: plan.features,
            aiCredits: plan.aiCredits,
          },
          startDate: new Date(),
          endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
          activatedAt: new Date(),
          lastPayment: null,
          creditPeriodKey: '',
          creditsAllocated: 0,
        });
      }

      return {
        user,
        company,
        token: jwt.sign({ id: user._id, role: user.role }, process.env.JWT_SECRET),
      };
    }

    async function seedActiveJobs(user, company, count) {
      await Job.insertMany(
        Array.from({ length: count }, (_, index) => ({
          title: `Limit Job ${index + 1}`,
          company: company._id,
          companyName: company.name,
          postedBy: user._id,
          status: 'Active',
        }))
      );
    }

    async function createOne(user, company, token, title) {
      return request(app)
        .post('/api/jobs')
        .set('Authorization', auth(token))
        .send({
          title,
          company: company._id,
          category: 'IT & Software',
          jobType: 'Full Time',
        });
    }

    it('enforces Free, Pro and Business active-job limits from plan configuration', async () => {
      const free = await createEmployerWithPlan('employer-free');
      await seedActiveJobs(free.user, free.company, 5);
      const freeBlocked = await createOne(free.user, free.company, free.token, 'Free Limit Extra');
      assert.equal(freeBlocked.status, 403);
      assert.match(freeBlocked.body.message, /limit reached/i);

      const pro = await createEmployerWithPlan('employer-pro');
      await seedActiveJobs(pro.user, pro.company, 24);
      assert.equal((await createOne(pro.user, pro.company, pro.token, 'Pro Limit 25')).status, 201);
      assert.equal((await createOne(pro.user, pro.company, pro.token, 'Pro Limit Extra')).status, 403);

      const business = await createEmployerWithPlan('employer-business');
      await seedActiveJobs(business.user, business.company, 99);
      assert.equal((await createOne(business.user, business.company, business.token, 'Business Limit 100')).status, 201);
      assert.equal((await createOne(business.user, business.company, business.token, 'Business Limit Extra')).status, 403);
    });
  });

  it('serves public plans from MongoDB filtered by role', async () => {
    const employers = await request(app).get('/api/subscriptions/plans?targetRole=employer').expect(200);
    assert.equal(employers.body.data.length, 3);
    assert.deepEqual(
      employers.body.data.map((p) => p.price),
      [0, 999, 2499]
    );
    assert.ok(employers.body.data.every((p) => p.targetRole === 'employer'));

    const seekers = await request(app).get('/api/subscriptions/plans?targetRole=seeker').expect(200);
    assert.equal(seekers.body.data.length, 2);
    assert.deepEqual(
      seekers.body.data.map((p) => p.price),
      [0, 299]
    );

    const invalid = await request(app).get('/api/subscriptions/plans?targetRole=admin').expect(400);
    assert.equal(invalid.body.success, false);
  });

  it('validates plan fields and records sanitized audit entries for admin plan changes', async () => {
    await assert.rejects(
      () => planService.createPlan({ name: 'Bad', slug: 'bad', targetRole: 'employer', price: 10, features: ['made_up_feature'] }),
      /Unknown feature/
    );
    await assert.rejects(
      () => planService.createPlan({ name: 'Bad', slug: 'bad', targetRole: 'employer', price: -1 }),
      /Price must be a non-negative integer BDT amount/
    );

    await assert.rejects(
      () => planService.createPlan({
        name: 'Invalid', slug: 'employer-invalid', targetRole: 'employer', price: 10, features: ['apiKey'],
      }),
      /Unknown feature/
    );

    const created = await planService.createPlan(
      {
        name: 'Employer Custom',
        slug: 'employer-custom',
        targetRole: 'employer',
        price: 1500,
        aiCredits: 20,
        features: ['advanced_insights'],
        featureDetails: [{ key: 'advanced_insights', label: 'Insights', description: 'Details' }],
        limits: { maxBulkCvFiles: 5 },
        store_password: 'super-secret-value',
      },
      ids.admin._id
    );
    assert.equal(created.price, 1500);
    assert.deepEqual(created.features, ['advanced_insights']);

    const deactivated = await planService.setPlanActive(created.id, false, ids.admin._id);
    assert.equal(deactivated.isActive, false);
    const active = await request(app).get('/api/subscriptions/plans?targetRole=employer').expect(200);
    assert.ok(!active.body.data.some((p) => p.slug === 'employer-custom'));

    const logs = await AuditLog.find({ action: { $in: ['plan.created', 'plan.deactivated'] } }).lean();
    assert.equal(logs.length, 2);
    assert.equal(JSON.stringify(logs).includes('super-secret-value'), false);
  });
});

describe('Access control and premium middleware', () => {
  it('keeps free features available and denies premium features to free users', async () => {
    const seekerAccess = await accessService.resolveAccess(ids.seeker);
    assert.equal(seekerAccess.isPremium, false);
    assert.ok(seekerAccess.features.includes('job_applications'));
    assert.ok(!seekerAccess.features.includes('ai_cv_review'));

    const employerAccess = await accessService.resolveAccess(ids.employer);
    assert.equal(employerAccess.isPremium, false);
    assert.ok(employerAccess.features.includes('basic_candidate_ranking'));
    assert.ok(!employerAccess.features.includes('advanced_insights'));

    const blocked = await request(guardApp).get('/insight').set('Authorization', auth(tokens.employer)).expect(403);
    assert.match(blocked.body.message, /active subscription/i);
    await request(guardApp).get('/active').set('Authorization', auth(tokens.seeker)).expect(403);
  });

  it('exempts admins from all subscription and credit requirements', async () => {
    const adminAccess = await accessService.resolveAccess(ids.admin);
    assert.equal(adminAccess.isAdmin, true);
    assert.equal(adminAccess.exemption, 'admin');
    assert.ok(adminAccess.features.includes('advanced_insights'));

    const active = await request(guardApp).get('/active').set('Authorization', auth(tokens.admin)).expect(200);
    assert.equal(active.body.ok, true);
    const insight = await request(guardApp).get('/insight').set('Authorization', auth(tokens.admin)).expect(200);
    assert.equal(insight.body.ok, true);

    const apiAccess = await request(app).get('/api/subscriptions/access').set('Authorization', auth(tokens.admin)).expect(200);
    assert.equal(apiAccess.body.data.isAdmin, true);
    assert.equal(apiAccess.body.data.aiCredits, null);
  });

  it('grants premium features only for role-matching active subscriptions', async () => {
    const employerPro = await planService.getPlanBySlug('employer-pro', 'employer');
    const pending = await subscriptionService.createPendingSubscription({ user: ids.employer, planId: employerPro._id });
    assert.equal(pending.status, 'pending');
    await request(guardApp).get('/active').set('Authorization', auth(tokens.employer)).expect(403);

    await Subscription.updateOne({ _id: pending._id }, {
      $set: {
        status: 'active',
        startDate: new Date(),
        endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        activatedAt: new Date(),
      },
    });
    const access = await accessService.resolveAccess(ids.employer);
    assert.equal(access.isPremium, true);
    assert.ok(access.premiumFeatures.includes('advanced_insights'));
    assert.ok(!access.premiumFeatures.includes('ai_cv_review'));

    await request(guardApp).get('/insight').set('Authorization', auth(tokens.employer)).expect(403); // insufficient credits
    await User.updateOne({ _id: ids.employer._id }, { $set: { aiCredits: 10 } });
    const insight = await request(guardApp).get('/insight').set('Authorization', auth(tokens.employer)).expect(200);
    assert.equal(insight.body.cost, 2);
    assert.equal(insight.body.balance, 10); // middleware never deducts credits

    await subscriptionService.cancelSubscription({ user: ids.employer, subscriptionId: pending._id, actor: ids.employer });
    await request(guardApp).get('/active').set('Authorization', auth(tokens.employer)).expect(403);
  });

  it('rejects role-mismatched plans, free checkouts, admin checkouts and duplicate open subscriptions', async () => {
    const seekerPro = await planService.getPlanBySlug('seeker-pro', 'seeker');
    const seekerFree = await planService.getPlanBySlug('seeker-free', 'seeker');

    await assert.rejects(
      () => subscriptionService.createPendingSubscription({ user: ids.seeker, planId: seekerFree._id }),
      /Free plans do not require checkout/
    );
    await assert.rejects(
      () => subscriptionService.createPendingSubscription({ user: ids.admin, planId: seekerPro._id }),
      /Admin accounts do not require a subscription/
    );
    await assert.rejects(
      () => subscriptionService.createPendingSubscription({ user: ids.employer, planId: seekerPro._id }),
      /not available for your role/
    );

    const first = await subscriptionService.createPendingSubscription({ user: ids.otherSeeker, planId: seekerPro._id });
    assert.equal(first.status, 'pending');
    await assert.rejects(
      () => subscriptionService.createPendingSubscription({ user: ids.otherSeeker, planId: seekerPro._id }),
      /unpaid checkout is already in progress/
    );

    // Abandoned pending checkouts are cancelled automatically once TTL expires.
    // Native driver update bypasses Mongoose's immutable createdAt guard for TTL testing.
    await Subscription.collection.updateOne(
      { _id: first._id },
      { $set: { createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } }
    );
    const renewed = await subscriptionService.createPendingSubscription({ user: ids.otherSeeker, planId: seekerPro._id });
    assert.notEqual(String(renewed._id), String(first._id));
    const old = await Subscription.findById(first._id);
    assert.equal(old.status, 'cancelled');
    assert.equal(old.cancellationReason, 'checkout_expired');
  });
});

describe('Subscription API endpoints', () => {
  it('returns user subscription, history, credit summary and credit ledger with cross-user protection', async () => {
    const me = await request(app).get('/api/subscriptions/me').set('Authorization', auth(tokens.seeker)).expect(200);
    assert.equal(me.body.data.hasActiveSubscription, false);

    const history = await request(app).get('/api/subscriptions/history').set('Authorization', auth(tokens.seeker)).expect(200);
    assert.ok(Array.isArray(history.body.data));

    const credits = await request(app).get('/api/subscriptions/credits').set('Authorization', auth(tokens.seeker)).expect(200);
    assert.equal(credits.body.data.balance, 0);

    const ledger = await request(app)
      .get('/api/subscriptions/credits/transactions')
      .set('Authorization', auth(tokens.seeker))
      .expect(200);
    assert.ok(Array.isArray(ledger.body.data));

    const employerSub = await Subscription.findOne({ user: ids.employer._id });
    const crossUser = await request(app)
      .post(`/api/subscriptions/${employerSub._id}/cancel`)
      .set('Authorization', auth(tokens.seeker))
      .expect(403);
    assert.match(crossUser.body.message, /own subscription/i);

    await request(app).get('/api/subscriptions/me').expect(401);
  });

  it('enforces rate limits with 429', async () => {
    const limiter = rateLimitMiddleware.createRateLimiter({ windowMs: 60000, max: 2, prefix: 'test-limit' });
    const mini = express();
    mini.get('/limited', limiter, (_req, res) => res.json({ ok: true }));
    rateLimitMiddleware.resetRateLimitStore();

    await request(mini).get('/limited').expect(200);
    await request(mini).get('/limited').expect(200);
    const third = await request(mini).get('/limited').expect(429);
    assert.ok(Number(third.headers['retry-after']) >= 1);
    rateLimitMiddleware.resetRateLimitStore();
  });
});
