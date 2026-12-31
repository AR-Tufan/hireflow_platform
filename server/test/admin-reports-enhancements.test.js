import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { PDFParse } from 'pdf-parse';

let mongod;
let app;
let User;
let Company;
let Job;
let Application;
let Subscription;
let Payment;
let SubscriptionPlan;
let CreditTransaction;
let PremiumFeatureUsage;
let recordPremiumFeatureUsage;
let adminToken;
let employerToken;
let seekerToken;
let employer;
let seeker;
let employerPlan;
let seekerPlan;
let company;

const auth = (token) => `Bearer ${token}`;
const DAY_MS = 24 * 60 * 60 * 1000;
const utc = (iso) => new Date(iso);
const START = utc('2026-12-31T00:00:00.000Z');
const END_EXCLUSIVE = utc('2027-01-04T00:00:00.000Z');
const END_INCLUSIVE = utc('2027-01-03T23:59:59.999Z');
const CUSTOM_QUERY = 'range=custom&startDate=2026-12-31&endDate=2027-01-03';

async function insertWithDate(Model, payload, createdAt) {
  return Model.collection.insertOne({ ...payload, createdAt, updatedAt: createdAt });
}

async function addUsage({ user, role, featureKey, eventKey, createdAt, metadata = {} }) {
  await insertWithDate(PremiumFeatureUsage, {
    user: user._id,
    userRole: role,
    featureKey,
    eventKey,
    metadata,
  }, createdAt);
}

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGO_URI = mongod.getUri();
  process.env.JWT_SECRET = 'reports-enhancement-secret';
  process.env.NODE_ENV = 'test';
  await mongoose.connect(process.env.MONGO_URI);

  const modelModules = await Promise.all([
    import('../src/models/User.js'),
    import('../src/models/Company.js'),
    import('../src/models/Job.js'),
    import('../src/models/Application.js'),
    import('../src/models/Subscription.js'),
    import('../src/models/Payment.js'),
    import('../src/models/SubscriptionPlan.js'),
    import('../src/models/CreditTransaction.js'),
    import('../src/models/PremiumFeatureUsage.js'),
  ]);
  [
    User, Company, Job, Application, Subscription, Payment,
    SubscriptionPlan, CreditTransaction, PremiumFeatureUsage,
  ] = modelModules.map((mod) => mod.default);

  const [{ default: appModule }, { ensureDefaultPlans }, usageService] = await Promise.all([
    import('../src/app.js'),
    import('../src/services/plan.service.js'),
    import('../src/services/premiumFeatureUsage.service.js'),
  ]);
  app = appModule;
  recordPremiumFeatureUsage = usageService.recordPremiumFeatureUsage;
  await ensureDefaultPlans();

  const [admin, employerDoc, seekerDoc] = await Promise.all([
    User.create({ name: 'Enhancement Admin', email: 'enh-admin@test.com', password: 'password123', role: 'admin', verificationStatus: 'verified' }),
    User.create({ name: 'Nadia Employer', email: 'nadia@hireflow.test', password: 'password123', role: 'employer', verificationStatus: 'verified' }),
    User.create({ name: 'Rafi Seeker', email: 'rafi@hireflow.test', password: 'password123', role: 'seeker', verificationStatus: 'verified' }),
  ]);
  employer = employerDoc;
  seeker = seekerDoc;
  adminToken = jwt.sign({ id: admin._id, role: admin.role }, process.env.JWT_SECRET);
  employerToken = jwt.sign({ id: employer._id, role: employer.role }, process.env.JWT_SECRET);
  seekerToken = jwt.sign({ id: seeker._id, role: seeker.role }, process.env.JWT_SECRET);
  employerPlan = await SubscriptionPlan.findOne({ targetRole: 'employer', price: { $gt: 0 } });
  seekerPlan = await SubscriptionPlan.findOne({ targetRole: 'seeker', price: { $gt: 0 } });
  company = await Company.create({ name: 'Aurora Labs', email: 'aurora@test.com', owner: employer._id });
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('Admin Reports - Custom Date Range & Premium Feature Usage', () => {
  it('enforces admin-only authorization and validates custom date parameters', async () => {
    for (const token of [employerToken, seekerToken]) {
      await request(app).get(`/api/admin/reports?${CUSTOM_QUERY}`).set('Authorization', auth(token)).expect(403);
      await request(app).get('/api/admin/reports/premium-feature-usage').set('Authorization', auth(token)).expect(403);
      await request(app).get(`/api/admin/reports/export?${CUSTOM_QUERY}&format=csv`).set('Authorization', auth(token)).expect(403);
    }
    await request(app).get(`/api/admin/reports?${CUSTOM_QUERY}`).expect(401);

    const badQueries = [
      'range=custom',
      'range=custom&startDate=2026-12-31',
      'range=custom&endDate=2027-01-03',
      'range=custom&startDate=31-12-2026&endDate=03-01-2027',
      'range=custom&startDate=2027-02-30&endDate=2027-03-01',
      'range=custom&startDate=2027-01-04&endDate=2027-01-03',
      'range=invalid',
      'range=custom&startDate=2026-12-31&endDate=2027-01-03&role=admin',
      'range=custom&startDate=2026-12-31&endDate=2027-01-03&feature=not_a_feature',
      'range=custom&startDate=2026-12-31&endDate=2027-01-03&subscriptionStatus=unknown',
      'range=custom&startDate=2026-12-31&endDate=2027-01-03&sortBy=userName',
    ];
    for (const query of badQueries) {
      const res = await request(app).get(`/api/admin/reports?${query}`).set('Authorization', auth(adminToken)).expect(400);
      assert.ok(res.body.message, `Expected error message for ${query}`);
    }

    const res = await request(app)
      .get(`/api/admin/reports/platform-usage?${CUSTOM_QUERY}`)
      .set('Authorization', auth(adminToken))
      .expect(200);
    assert.equal(res.body.data.range.key, 'custom');
    assert.equal(res.body.data.range.startDate, START.toISOString());
    assert.equal(res.body.data.range.endDate, END_EXCLUSIVE.toISOString());
    assert.equal(res.body.data.range.endDateInclusive, END_INCLUSIVE.toISOString());
  });

  it('applies exact UTC boundaries inclusively for cross-month and cross-year ranges', async () => {
    await Promise.all([
      User.deleteMany({ role: { $ne: 'admin' } }),
      Job.deleteMany({}),
      Application.deleteMany({}),
      Subscription.deleteMany({}),
      Payment.deleteMany({}),
      PremiumFeatureUsage.deleteMany({}),
    ]);

    // Recreate main users with boundary-safe registration dates.
    await insertWithDate(User, {
      name: 'Nadia Employer', email: 'nadia@hireflow.test', password: 'hashed',
      role: 'employer', verificationStatus: 'verified', aiCredits: 0,
    }, utc('2026-12-30T23:59:59.999Z'));
    await insertWithDate(User, {
      name: 'Rafi Seeker', email: 'rafi@hireflow.test', password: 'hashed',
      role: 'seeker', verificationStatus: 'verified', aiCredits: 0,
    }, START);
    await insertWithDate(User, {
      name: 'Maya Employer', email: 'maya@hireflow.test', password: 'hashed',
      role: 'employer', verificationStatus: 'verified', aiCredits: 0,
    }, utc('2027-01-01T12:00:00.000Z'));
    await insertWithDate(User, {
      name: 'Samir Seeker', email: 'samir@hireflow.test', password: 'hashed',
      role: 'seeker', verificationStatus: 'verified', aiCredits: 0,
    }, END_INCLUSIVE);
    await insertWithDate(User, {
      name: 'Future Seeker', email: 'future@hireflow.test', password: 'hashed',
      role: 'seeker', verificationStatus: 'verified', aiCredits: 0,
    }, END_EXCLUSIVE);

    employer = await User.findOne({ email: 'nadia@hireflow.test' });
    seeker = await User.findOne({ email: 'rafi@hireflow.test' });
    employerToken = jwt.sign({ id: employer._id, role: employer.role }, process.env.JWT_SECRET);
    seekerToken = jwt.sign({ id: seeker._id, role: seeker.role }, process.env.JWT_SECRET);
    const emp = employer;
    const seek = seeker;
    await insertWithDate(Job, {
      title: 'Before Range Job', slug: 'before-range', company: company._id,
      companyName: company.name, postedBy: emp._id, status: 'Active',
    }, utc('2026-12-30T23:59:59.999Z'));
    await insertWithDate(Job, {
      title: 'Start Boundary Job', slug: 'start-boundary', company: company._id,
      companyName: company.name, postedBy: emp._id, status: 'Active',
    }, START);
    await insertWithDate(Job, {
      title: 'End Boundary Job', slug: 'end-boundary', company: company._id,
      companyName: company.name, postedBy: emp._id, status: 'Active',
    }, END_INCLUSIVE);
    await insertWithDate(Job, {
      title: 'After Range Job', slug: 'after-range', company: company._id,
      companyName: company.name, postedBy: emp._id, status: 'Active',
    }, END_EXCLUSIVE);
    await insertWithDate(Application, {
      job: (await Job.findOne({ slug: 'end-boundary' }))._id,
      applicant: seek._id, company: company._id, employer: emp._id, status: 'Pending',
    }, END_INCLUSIVE);

    // Verified paid payment on both inclusive boundaries, plus one just outside.
    await insertWithDate(Payment, {
      user: emp._id, subscription: new mongoose.Types.ObjectId(), transactionId: 'TXN-CUSTOM-START',
      amount: 999, currency: 'BDT', status: 'paid',
      planSnapshot: { planId: employerPlan._id, name: employerPlan.name, slug: employerPlan.slug, price: 999, currency: 'BDT' },
      verifiedAt: START,
    }, START);
    await insertWithDate(Payment, {
      user: seek._id, subscription: new mongoose.Types.ObjectId(), transactionId: 'TXN-CUSTOM-END',
      amount: 299, currency: 'BDT', status: 'paid',
      planSnapshot: { planId: seekerPlan._id, name: seekerPlan.name, slug: seekerPlan.slug, price: 299, currency: 'BDT' },
      verifiedAt: END_INCLUSIVE,
    }, END_INCLUSIVE);
    await insertWithDate(Payment, {
      user: seek._id, subscription: new mongoose.Types.ObjectId(), transactionId: 'TXN-CUSTOM-AFTER',
      amount: 299, currency: 'BDT', status: 'paid',
      planSnapshot: { planId: seekerPlan._id, name: seekerPlan.name, slug: seekerPlan.slug, price: 299, currency: 'BDT' },
      verifiedAt: END_EXCLUSIVE,
    }, END_EXCLUSIVE);

    const res = await request(app)
      .get(`/api/admin/reports?${CUSTOM_QUERY}`)
      .set('Authorization', auth(adminToken))
      .expect(200);
    const { range, platformUsage, premiumSubscriptions, premiumFeatureUsage } = res.body.data;
    assert.equal(range.label, 'Custom: 31 Dec 2026 - 03 Jan 2027');
    assert.equal(range.spansYears, true);
    assert.equal(range.days, 4);
    assert.equal(range.fileKey, 'custom-2026-12-31_to-2027-01-03');
    assert.deepEqual(platformUsage.users.growthTrend.map((p) => p.key), [
      '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03',
    ]);
    assert.match(platformUsage.users.growthTrend[0].label, /2026/);
    assert.match(platformUsage.users.growthTrend[1].label, /2027/);
    assert.equal(platformUsage.users.total, 3);
    assert.equal(platformUsage.users.employers, 1);
    assert.equal(platformUsage.users.seekers, 2);
    assert.equal(platformUsage.users.admins, 1);
    assert.equal(platformUsage.activity.jobsPosted, 2);
    assert.equal(platformUsage.activity.applicationsSubmitted, 1);
    assert.equal(premiumSubscriptions.period.successfulPurchases, 2);
    assert.equal(premiumSubscriptions.period.revenueBdt, 1298);
    assert.equal(premiumFeatureUsage.summary.totalEvents, 0);
    assert.equal(premiumFeatureUsage.usageTrend.length, 4);
  });

  it('reports premium feature usage counts, unique users, filters, sorting and pagination', async () => {
    const users = await User.find({ email: { $in: ['nadia@hireflow.test', 'maya@hireflow.test', 'rafi@hireflow.test', 'samir@hireflow.test'] } });
    const byEmail = Object.fromEntries(users.map((u) => [u.email, u]));
    const nadia = byEmail['nadia@hireflow.test'];
    const maya = byEmail['maya@hireflow.test'];
    const rafi = byEmail['rafi@hireflow.test'];
    const samir = byEmail['samir@hireflow.test'];

    await Subscription.create([
      {
        user: nadia._id, plan: employerPlan._id, userRole: 'employer', status: 'active',
        planSnapshot: { planId: employerPlan._id, name: employerPlan.name, slug: employerPlan.slug, targetRole: 'employer', price: 999, currency: 'BDT' },
        startDate: utc('2026-12-20T00:00:00.000Z'), endDate: utc('2027-01-20T00:00:00.000Z'),
      },
      {
        user: maya._id, plan: employerPlan._id, userRole: 'employer', status: 'expired',
        planSnapshot: { planId: employerPlan._id, name: employerPlan.name, slug: employerPlan.slug, targetRole: 'employer', price: 999, currency: 'BDT' },
        startDate: utc('2026-11-01T00:00:00.000Z'), endDate: utc('2026-12-01T00:00:00.000Z'),
      },
      {
        user: rafi._id, plan: seekerPlan._id, userRole: 'seeker', status: 'active',
        planSnapshot: { planId: seekerPlan._id, name: seekerPlan.name, slug: seekerPlan.slug, targetRole: 'seeker', price: 299, currency: 'BDT' },
        startDate: utc('2026-12-20T00:00:00.000Z'), endDate: utc('2027-01-20T00:00:00.000Z'),
      },
    ]);

    // Nadia (active employer): 3 hiring_analytics + 2 advanced_insights
    await addUsage({ user: nadia, role: 'employer', featureKey: 'hiring_analytics', eventKey: 'u-nadia-ha-1', createdAt: START });
    await addUsage({ user: nadia, role: 'employer', featureKey: 'hiring_analytics', eventKey: 'u-nadia-ha-2', createdAt: utc('2027-01-01T09:00:00.000Z') });
    await addUsage({ user: nadia, role: 'employer', featureKey: 'hiring_analytics', eventKey: 'u-nadia-ha-3', createdAt: END_INCLUSIVE });
    await addUsage({ user: nadia, role: 'employer', featureKey: 'advanced_insights', eventKey: 'u-nadia-ai-1', createdAt: utc('2027-01-02T10:00:00.000Z') });
    await addUsage({ user: nadia, role: 'employer', featureKey: 'advanced_insights', eventKey: 'u-nadia-ai-2', createdAt: utc('2027-01-02T11:00:00.000Z') });
    // Maya (expired employer): 1 hiring_analytics
    await addUsage({ user: maya, role: 'employer', featureKey: 'hiring_analytics', eventKey: 'u-maya-ha-1', createdAt: utc('2027-01-01T15:00:00.000Z') });
    // Rafi (active seeker): 2 application_analytics + 1 ai_cv_review
    await addUsage({ user: rafi, role: 'seeker', featureKey: 'application_analytics', eventKey: 'u-rafi-aa-1', createdAt: utc('2027-01-01T10:00:00.000Z') });
    await addUsage({ user: rafi, role: 'seeker', featureKey: 'application_analytics', eventKey: 'u-rafi-aa-2', createdAt: utc('2027-01-03T10:00:00.000Z') });
    await addUsage({ user: rafi, role: 'seeker', featureKey: 'ai_cv_review', eventKey: 'u-rafi-cv-1', createdAt: utc('2027-01-02T12:00:00.000Z') });
    // Samir (no subscription): 1 application_analytics
    await addUsage({ user: samir, role: 'seeker', featureKey: 'application_analytics', eventKey: 'u-samir-aa-1', createdAt: utc('2027-01-02T13:00:00.000Z') });
    // Outside custom range: must never be included.
    await addUsage({ user: rafi, role: 'seeker', featureKey: 'ai_cv_review', eventKey: 'u-rafi-outside', createdAt: END_EXCLUSIVE });

    const base = `/api/admin/reports/premium-feature-usage?${CUSTOM_QUERY}`;
    const all = (await request(app).get(base).set('Authorization', auth(adminToken)).expect(200)).body.data;
    assert.equal(all.summary.totalEvents, 10);
    assert.equal(all.summary.uniqueUsers, 4);
    assert.equal(all.summary.employerUsageCount, 6);
    assert.equal(all.summary.seekerUsageCount, 4);
    assert.equal(all.summary.featuresUsed, 4);
    assert.equal(all.usageTrend.length, 4);
    assert.equal(all.usageTrend.reduce((sum, p) => sum + p.count, 0), 10);
    assert.equal(all.featureBreakdown.find((f) => f.featureKey === 'hiring_analytics').totalUsage, 4);
    assert.equal(all.featureBreakdown.find((f) => f.featureKey === 'hiring_analytics').uniqueUsers, 2);
    assert.equal(all.featureBreakdown.find((f) => f.featureKey === 'hiring_analytics').employerUsage, 4);
    assert.equal(all.featureBreakdown.find((f) => f.featureKey === 'hiring_analytics').trend.length, 4);
    assert.equal(all.userWiseUsage.length, 6);
    assert.equal(all.pagination.total, 6);
    const nadiaHa = all.userWiseUsage.find((r) => r.userEmail === 'nadia@hireflow.test' && r.featureKey === 'hiring_analytics');
    assert.equal(nadiaHa.totalUsageCount, 3);
    assert.equal(nadiaHa.firstUsedAt, START.toISOString());
    assert.equal(nadiaHa.lastUsedAt, END_INCLUSIVE.toISOString());
    assert.equal(nadiaHa.premiumPlan, employerPlan.name);
    assert.equal(nadiaHa.subscriptionStatus, 'active');
    assert.equal(nadiaHa.userRoleLabel, 'Employer');

    const byRole = (await request(app).get(`${base}&role=seeker`).set('Authorization', auth(adminToken)).expect(200)).body.data;
    assert.equal(byRole.summary.totalEvents, 4);
    assert.equal(byRole.summary.uniqueUsers, 2);
    assert.equal(byRole.summary.employerUsageCount, 0);
    assert.ok(byRole.userWiseUsage.every((r) => r.userRole === 'seeker'));

    const byFeature = (await request(app).get(`${base}&feature=hiring_analytics`).set('Authorization', auth(adminToken)).expect(200)).body.data;
    assert.equal(byFeature.summary.totalEvents, 4);
    assert.equal(byFeature.summary.uniqueUsers, 2);
    assert.equal(byFeature.featureBreakdown.length, 1);

    const byStatus = (await request(app).get(`${base}&subscriptionStatus=active`).set('Authorization', auth(adminToken)).expect(200)).body.data;
    assert.equal(byStatus.summary.totalEvents, 8);
    assert.equal(byStatus.summary.uniqueUsers, 2);
    assert.ok(byStatus.userWiseUsage.every((r) => r.subscriptionStatus === 'active'));

    const bySearch = (await request(app).get(`${base}&search=nadia@hireflow.test`).set('Authorization', auth(adminToken)).expect(200)).body.data;
    assert.equal(bySearch.summary.totalEvents, 5);
    assert.ok(bySearch.userWiseUsage.every((r) => r.userEmail === 'nadia@hireflow.test'));

    const sortedCount = (await request(app).get(`${base}&sortBy=usageCount&sortOrder=asc&limit=3&page=1`).set('Authorization', auth(adminToken)).expect(200)).body.data;
    assert.equal(sortedCount.userWiseUsage.length, 3);
    assert.equal(sortedCount.pagination.totalPages, 2);
    assert.ok(sortedCount.userWiseUsage[0].totalUsageCount <= sortedCount.userWiseUsage[1].totalUsageCount);
    const page2 = (await request(app).get(`${base}&sortBy=usageCount&sortOrder=asc&limit=3&page=2`).set('Authorization', auth(adminToken)).expect(200)).body.data;
    assert.notEqual(sortedCount.userWiseUsage[0].featureKey + sortedCount.userWiseUsage[0].userName, page2.userWiseUsage[0].featureKey + page2.userWiseUsage[0].userName);

    const sortedDate = (await request(app).get(`${base}&sortBy=lastUsedAt&sortOrder=desc`).set('Authorization', auth(adminToken)).expect(200)).body.data;
    assert.equal(sortedDate.userWiseUsage[0].lastUsedAt, END_INCLUSIVE.toISOString());
  });

  it('prevents duplicate usage from retries/repeated middleware and ignores credit allocations or purchases', async () => {
    const before = await PremiumFeatureUsage.countDocuments({});
    const eventKey = 'operation:ai_cv_review:dedupe:ref-1';
    const first = await recordPremiumFeatureUsage({
      user: seeker._id, role: 'seeker', featureKey: 'ai_cv_review',
      eventKey, metadata: { source: 'ai_credit_debit', creditsCharged: 2, secretApiKey: 'MUST-NOT-STORE' },
    });
    const second = await recordPremiumFeatureUsage({
      user: seeker._id, role: 'seeker', featureKey: 'ai_cv_review',
      eventKey, metadata: { source: 'ai_credit_debit', creditsCharged: 2 },
    });
    assert.equal(first, true);
    assert.equal(second, false);
    assert.equal(await PremiumFeatureUsage.countDocuments({}), before + 1);
    const saved = await PremiumFeatureUsage.findOne({ eventKey }).lean();
    assert.equal(saved.metadata.secretApiKey, undefined);
    assert.equal(saved.metadata.creditsCharged, 2);
    await PremiumFeatureUsage.deleteOne({ eventKey });

    // Credit allocations/expiries/refunds and payment docs must never become usage.
    await insertWithDate(CreditTransaction, {
      user: seeker._id, type: 'credit', amount: 50, balanceAfter: 50, state: 'applied',
      referenceId: 'allocate:P0', description: 'Monthly AI credits',
    }, utc('2027-01-01T00:00:00.000Z'));
    const countAfterCredit = (await request(app)
      .get(`/api/admin/reports/premium-feature-usage?${CUSTOM_QUERY}`)
      .set('Authorization', auth(adminToken)).expect(200)).body.data.summary.totalEvents;
    assert.equal(countAfterCredit, 10);

  });

  it('deduplicates repeated premium feature middleware calls on the actual route', async () => {
    const nadia = await User.findOne({ email: 'nadia@hireflow.test' });
    const countBefore = await PremiumFeatureUsage.countDocuments({
      user: nadia._id, featureKey: 'hiring_analytics',
    });
    await request(app).get('/api/users/me/employer-analytics')
      .set('Authorization', auth(employerToken)).expect(200);
    await request(app).get('/api/users/me/employer-analytics')
      .set('Authorization', auth(employerToken)).expect(200);
    const countAfter = await PremiumFeatureUsage.countDocuments({
      user: nadia._id, featureKey: 'hiring_analytics',
    });
    assert.ok(countAfter >= countBefore);
    assert.equal(countAfter - countBefore, 1);
    // Remove the route-generated event so subsequent export assertions stay deterministic.
    await PremiumFeatureUsage.deleteMany({
      user: nadia._id, featureKey: 'hiring_analytics', eventKey: { $regex: '^route:' },
    });
  });

  it('exports CSV and PDF for the custom range with role, feature, status and search filters', async () => {
    const filters = '&role=employer&feature=hiring_analytics&subscriptionStatus=active&search=nadia';
    const csv = await request(app)
      .get(`/api/admin/reports/export?${CUSTOM_QUERY}&format=csv&report=premium-feature-usage${filters}`)
      .set('Authorization', auth(adminToken))
      .expect(200);
    assert.match(csv.headers['content-disposition'], /attachment; filename="HireFlow-premium-feature-usage-custom-2026-12-31_to-2027-01-03-/);
    assert.match(csv.headers['content-type'], /text\/csv/);
    const text = csv.text;
    assert.match(text, /HireFlow Admin Platform Analytics & Reports/);
    assert.match(text, /Date Range,Custom: 31 Dec 2026 - 03 Jan 2027/);
    assert.match(text, /Period End,"?2027-01-03 \(UTC, inclusive\)"?/);
    assert.match(text, /Total Premium Feature Usage Events,3/);
    assert.match(text, /Nadia Employer/);
    assert.match(text, /Hiring analytics/);
    assert.doesNotMatch(text, /Rafi Seeker/);
    assert.doesNotMatch(text, /Maya Employer/);
    assert.doesNotMatch(text, /AI CV review/);

    const pdfRes = await request(app)
      .get(`/api/admin/reports/export?${CUSTOM_QUERY}&format=pdf&report=premium-feature-usage${filters}`)
      .set('Authorization', auth(adminToken))
      .buffer(true)
      .parse((res, callback) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    assert.match(pdfRes.headers['content-type'], /application\/pdf/);
    assert.equal(pdfRes.body.subarray(0, 5).toString(), '%PDF-');
    const parser = new PDFParse({ data: pdfRes.body });
    const parsed = await parser.getText();
    await parser.destroy();
    assert.match(parsed.text, /HIREFLOW/);
    assert.match(parsed.text, /Report 3: Premium Feature Usage Analytics/);
    assert.match(parsed.text, /Date Range: Custom: 31 Dec 2026 - 03 Jan 2027/);
    assert.match(parsed.text, /Nadia Employer/);
    assert.match(parsed.text, /Hiring analytics/);

    const fullCsv = await request(app)
      .get(`/api/admin/reports/export?${CUSTOM_QUERY}&format=csv&report=both`)
      .set('Authorization', auth(adminToken))
      .expect(200);
    assert.match(fullCsv.text, /Report 1: Platform Usage Analytics|Platform User Statistics/);
    assert.match(fullCsv.text, /Premium Feature Usage Summary/);
    assert.match(fullCsv.text, /Total Registered Users \(Employers \+ Seekers\),3/);
  });

  it('keeps predefined ranges, all three reports and exports functional', async () => {
    const bundle = (await request(app).get('/api/admin/reports?range=all')
      .set('Authorization', auth(adminToken)).expect(200)).body.data;
    assert.equal(bundle.range.key, 'all');
    assert.ok(bundle.platformUsage.users.total >= 5);
    assert.ok(bundle.premiumSubscriptions.lifetime.successfulPurchases >= 3);
    assert.ok(bundle.premiumFeatureUsage.summary.totalEvents >= 11);

    for (const path of [
      '/api/admin/reports/platform-usage?range=7d',
      '/api/admin/reports/premium-subscriptions?range=30d',
      '/api/admin/reports/premium-feature-usage?range=30d',
      '/api/admin/reports/export?range=7d&format=csv&report=platform-usage',
      '/api/admin/reports/export?range=30d&format=pdf&report=both',
    ]) {
      await request(app).get(path).set('Authorization', auth(adminToken)).expect(200);
    }
  });
});
