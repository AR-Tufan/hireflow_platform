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
let Interview;
let Subscription;
let Payment;
let SubscriptionPlan;
let adminToken;
let seekerToken;
let employerToken;
let company;

const auth = (token) => `Bearer ${token}`;
const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(days) {
  return new Date(Date.now() - days * DAY_MS);
}

async function insertWithDate(Model, payload, createdAt = new Date()) {
  return Model.collection.insertOne({
    ...payload,
    createdAt,
    updatedAt: createdAt,
  });
}

async function createPaidPayment({ user, plan, amount, price = amount, verifiedAt = new Date(), subscriptionId = null }) {
  const subId = subscriptionId || new mongoose.Types.ObjectId();
  const payment = await Payment.create({
    user: user._id,
    subscription: subId,
    transactionId: `TXN-${subId}-${Math.random()}`,
    planSnapshot: {
      planId: plan._id,
      name: plan.name,
      slug: plan.slug,
      targetRole: plan.targetRole,
      price,
      currency: 'BDT',
      billingCycle: 'monthly',
      features: plan.features,
      aiCredits: plan.aiCredits,
    },
    amount,
    currency: 'BDT',
    status: 'paid',
    verifiedAt,
    providerTransactionId: `PROV-${subId}-${Math.random()}`,
    validationId: `VAL-${subId}-${Math.random()}`,
  });
  return { payment, subId };
}

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGO_URI = mongod.getUri();
  process.env.JWT_SECRET = 'reports-test-secret';
  process.env.NODE_ENV = 'test';
  await mongoose.connect(process.env.MONGO_URI);

  const modules = await Promise.all([
    import('../src/app.js'),
    import('../src/models/User.js'),
    import('../src/models/Company.js'),
    import('../src/models/Job.js'),
    import('../src/models/Application.js'),
    import('../src/models/Interview.js'),
    import('../src/models/Subscription.js'),
    import('../src/models/Payment.js'),
    import('../src/models/SubscriptionPlan.js'),
    import('../src/services/plan.service.js'),
  ]);
  app = modules[0].default;
  [User, Company, Job, Application, Interview, Subscription, Payment, SubscriptionPlan] = await Promise.all(
    [
      import('../src/models/User.js'),
      import('../src/models/Company.js'),
      import('../src/models/Job.js'),
      import('../src/models/Application.js'),
      import('../src/models/Interview.js'),
      import('../src/models/Subscription.js'),
      import('../src/models/Payment.js'),
      import('../src/models/SubscriptionPlan.js'),
    ].map((m) => m.then((mod) => mod.default))
  );
  await modules[9].ensureDefaultPlans();

  const admin = await User.create({
    name: 'Reports Admin',
    email: 'reports-admin@test.com',
    password: 'password123',
    role: 'admin',
    verificationStatus: 'verified',
  });
  const employer = await User.create({
    name: 'Reports Employer',
    email: 'reports-employer@test.com',
    password: 'password123',
    role: 'employer',
    verificationStatus: 'verified',
  });
  const seeker = await User.create({
    name: 'Reports Seeker',
    email: 'reports-seeker@test.com',
    password: 'password123',
    role: 'seeker',
    verificationStatus: 'verified',
  });
  adminToken = jwt.sign({ id: admin._id, role: admin.role }, process.env.JWT_SECRET);
  employerToken = jwt.sign({ id: employer._id, role: employer.role }, process.env.JWT_SECRET);
  seekerToken = jwt.sign({ id: seeker._id, role: seeker.role }, process.env.JWT_SECRET);
  const companyOwner = await User.findOne({ email: 'reports-employer@test.com' });
  company = await Company.create({ name: 'Reports Tech', email: 'reports-tech@test.com', owner: companyOwner._id });
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('Admin Platform Analytics & Reports', () => {
  it('allows admin access and blocks non-admin and unauthenticated users', async () => {
    await request(app).get('/api/admin/reports').set('Authorization', auth(adminToken)).expect(200);
    await request(app).get('/api/admin/reports/platform-usage').set('Authorization', auth(adminToken)).expect(200);
    await request(app).get('/api/admin/reports/premium-subscriptions').set('Authorization', auth(adminToken)).expect(200);
    await request(app).get('/api/admin/reports/export?format=csv').set('Authorization', auth(adminToken)).expect(200);

    for (const token of [seekerToken, employerToken]) {
      await request(app).get('/api/admin/reports').set('Authorization', auth(token)).expect(403);
      await request(app).get('/api/admin/reports/platform-usage').set('Authorization', auth(token)).expect(403);
      await request(app).get('/api/admin/reports/premium-subscriptions').set('Authorization', auth(token)).expect(403);
      await request(app).get('/api/admin/reports/export?format=pdf').set('Authorization', auth(token)).expect(403);
    }
    await request(app).get('/api/admin/reports').expect(401);
    await request(app).get('/api/admin/reports?range=invalid').set('Authorization', auth(adminToken)).expect(400);
  });

  it('handles an empty database with zero counts and no NaN percentages', async () => {
    await Promise.all([
      User.deleteMany({ role: { $ne: 'admin' } }),
      Job.deleteMany({}),
      Application.deleteMany({}),
      Interview.deleteMany({}),
      Subscription.deleteMany({}),
      Payment.deleteMany({}),
    ]);
    const res = await request(app).get('/api/admin/reports?range=all').set('Authorization', auth(adminToken)).expect(200);
    const { platformUsage, premiumSubscriptions } = res.body.data;
    assert.equal(platformUsage.users.total, 0);
    assert.equal(platformUsage.activity.interviewConversionRate, 0);
    assert.equal(platformUsage.distribution.employerPercentage, 0);
    assert.equal(premiumSubscriptions.current.premiumPenetrationPercentage, 0);
    assert.equal(premiumSubscriptions.lifetime.revenueBdt, 0);
    assert.equal(premiumSubscriptions.lifetime.uniqueTotal, 0);
    assert.ok(platformUsage.users.growthTrend.length >= 1);
  });

  it('filters registrations, jobs, applications and interviews by 7d/30d/all and reports accurate role counts', async () => {
    const baseUsers = [
      { name: 'Reports Employer', email: 'reports-employer@test.com', password: 'password123', role: 'employer', verificationStatus: 'verified' },
      { name: 'Reports Seeker', email: 'reports-seeker@test.com', password: 'password123', role: 'seeker', verificationStatus: 'verified' },
    ];
    await User.create(baseUsers);
    await User.create([
      { name: 'Old Employer', email: 'old-emp@test.com', password: 'password123', role: 'employer', verificationStatus: 'verified' },
      { name: 'Recent Employer A', email: 'rec-emp1@test.com', password: 'password123', role: 'employer', verificationStatus: 'verified' },
      { name: 'Recent Employer B', email: 'rec-emp2@test.com', password: 'password123', role: 'employer', verificationStatus: 'verified' },
      { name: 'Recent Seeker A', email: 'rec-seek1@test.com', password: 'password123', role: 'seeker', verificationStatus: 'verified' },
    ]);
    await User.collection.updateOne({ email: 'old-emp@test.com' }, { $set: { createdAt: daysAgo(45), updatedAt: daysAgo(45) } });
    await User.collection.updateOne({ email: 'rec-emp2@test.com' }, { $set: { createdAt: daysAgo(20), updatedAt: daysAgo(20) } });

    await insertWithDate(Job, {
      title: 'Old Job', slug: 'old-job', company: company._id, companyName: company.name,
      postedBy: (await User.findOne({ email: 'old-emp@test.com' }))._id,
      category: 'IT & Software', jobType: 'Full Time', status: 'Active',
    }, daysAgo(45));
    await insertWithDate(Job, {
      title: 'Recent Job', slug: 'recent-job', company: company._id, companyName: company.name,
      postedBy: (await User.findOne({ email: 'rec-emp1@test.com' }))._id,
      category: 'Engineering', jobType: 'Full Time', status: 'Active',
    }, daysAgo(5));

    const seekerA = await User.findOne({ email: 'rec-seek1@test.com' });
    const recentJob = await Job.findOne({ title: 'Recent Job' });
    const oldJob = await Job.findOne({ title: 'Old Job' });
    await insertWithDate(Application, {
      job: recentJob._id, applicant: seekerA._id, company: company._id,
      employer: (await User.findOne({ email: 'rec-emp1@test.com' }))._id,
      status: 'Shortlisted', timeline: [{ stage: 'Application Submitted', at: daysAgo(5) }, { stage: 'Shortlisted', at: daysAgo(4) }],
    }, daysAgo(5));
    await insertWithDate(Application, {
      job: oldJob._id, applicant: seekerA._id, company: company._id,
      employer: (await User.findOne({ email: 'old-emp@test.com' }))._id,
      status: 'Pending', timeline: [{ stage: 'Application Submitted', at: daysAgo(45) }],
    }, daysAgo(45));

    const seven = (await request(app).get('/api/admin/reports/platform-usage?range=7d').set('Authorization', auth(adminToken)).expect(200)).body.data;
    assert.equal(seven.users.total, 4);
    assert.equal(seven.users.employers, 2);
    assert.equal(seven.users.seekers, 2);
    assert.equal(seven.distribution.employerPercentage, 50);
    assert.equal(seven.activity.jobsPosted, 1);
    assert.equal(seven.activity.applicationsSubmitted, 1);
    assert.equal(seven.activity.trend.length, 8);
    assert.equal(seven.funnel.shortlisted, 1);

    const thirty = (await request(app).get('/api/admin/reports/platform-usage?range=30d').set('Authorization', auth(adminToken)).expect(200)).body.data;
    assert.equal(thirty.users.total, 5);
    assert.equal(thirty.users.employers, 3);
    assert.equal(thirty.users.seekers, 2);
    assert.equal(thirty.funnel.submitted, 1);

    const all = (await request(app).get('/api/admin/reports/platform-usage?range=all').set('Authorization', auth(adminToken)).expect(200)).body.data;
    assert.equal(all.users.total, 6);
    assert.equal(all.users.employers, 4);
    assert.equal(all.users.seekers, 2);
    assert.equal(all.activity.jobsPosted, 2);
    assert.equal(all.activity.applicationsSubmitted, 2);
    assert.equal(all.funnel.submitted, 2);
    assert.equal(all.users.growthTrend.length, 2);
  });

  it('does not double-count applications that reached the Interview stage', async () => {
    await Job.deleteMany({});
    await Application.deleteMany({});
    await Interview.deleteMany({});

    const seeker = await User.findOne({ email: 'rec-seek1@test.com' });
    const employer = await User.findOne({ email: 'rec-emp1@test.com' });
    const job = await Job.create({
      title: 'Interview Test Job', slug: 'interview-test-job', company: company._id,
      companyName: company.name, postedBy: employer._id, status: 'Active',
    });

    const appInterviewStatus = await Application.create({
      job: job._id, applicant: seeker._id, company: company._id, employer: employer._id,
      status: 'Interview', timeline: [{ stage: 'Interview', at: new Date() }],
    });
    await Application.create({
      job: job._id, applicant: employer._id, company: company._id, employer: employer._id,
      status: 'Hired', timeline: [{ stage: 'Interview', at: new Date() }, { stage: 'Hired', at: new Date() }],
    });
    await Application.create({
      job: job._id, applicant: (await User.findOne({ email: 'reports-seeker@test.com' }))._id,
      company: company._id, employer: employer._id, status: 'Pending',
      timeline: [{ stage: 'Application Submitted', at: new Date() }],
    });

    await Interview.create([
      { application: appInterviewStatus._id, job: job._id, applicant: seeker._id, employer: employer._id, dateTime: new Date(Date.now() + DAY_MS) },
      { application: appInterviewStatus._id, job: job._id, applicant: seeker._id, employer: employer._id, dateTime: new Date(Date.now() + 2 * DAY_MS) },
    ]);

    const report = (await request(app).get('/api/admin/reports/platform-usage?range=7d').set('Authorization', auth(adminToken)).expect(200)).body.data;
    assert.equal(report.activity.interviewsScheduled, 2);
    assert.equal(report.activity.applicationsReachedInterview, 2);
    assert.equal(report.activity.applicationsSubmitted, 3);
    assert.equal(report.activity.interviewConversionRate, 66.7);
    assert.equal(report.funnel.interview, 2);
    assert.equal(report.funnel.hired, 1);
    assert.equal(report.funnel.shortlisted, 2);
  });

  it('calculates current vs lifetime premium users, excludes pending/failed payments, prevents renewal inflation, and sums revenue', async () => {
    await Subscription.deleteMany({});
    await Payment.deleteMany({});
    const employerPlan = await SubscriptionPlan.findOne({ targetRole: 'employer', price: { $gt: 0 } });
    const seekerPlan = await SubscriptionPlan.findOne({ targetRole: 'seeker', price: { $gt: 0 } });

    const emp1 = await User.findOne({ email: 'rec-emp1@test.com' });
    const emp2 = await User.findOne({ email: 'rec-emp2@test.com' });
    const seek1 = await User.findOne({ email: 'rec-seek1@test.com' });
    const seek2 = await User.findOne({ email: 'reports-seeker@test.com' });

    // emp1: active subscription with two renewals (same unique customer, 2 successful purchases)
    const e1p1 = await createPaidPayment({ user: emp1, plan: employerPlan, amount: employerPlan.price, verifiedAt: daysAgo(3) });
    await Subscription.create({
      user: emp1._id, plan: employerPlan._id, userRole: 'employer', status: 'active',
      planSnapshot: { planId: employerPlan._id, price: employerPlan.price, currency: 'BDT', targetRole: 'employer' },
      startDate: daysAgo(3), endDate: new Date(Date.now() + 25 * DAY_MS), lastPayment: e1p1.payment._id,
    });
    const e1p2 = await createPaidPayment({ user: emp1, plan: employerPlan, amount: employerPlan.price, verifiedAt: daysAgo(1) });
    await Subscription.create({
      user: emp1._id, plan: employerPlan._id, userRole: 'employer', status: 'expired',
      planSnapshot: { planId: employerPlan._id, price: employerPlan.price, currency: 'BDT', targetRole: 'employer' },
      startDate: daysAgo(40), endDate: daysAgo(10), lastPayment: e1p2.payment._id,
    });

    // emp2: active subscription
    const e2p = await createPaidPayment({ user: emp2, plan: employerPlan, amount: employerPlan.price, verifiedAt: daysAgo(2) });
    await Subscription.create({
      user: emp2._id, plan: employerPlan._id, userRole: 'employer', status: 'active',
      planSnapshot: { planId: employerPlan._id, price: employerPlan.price, currency: 'BDT', targetRole: 'employer' },
      startDate: daysAgo(2), endDate: new Date(Date.now() + 28 * DAY_MS), lastPayment: e2p.payment._id,
    });

    // seek1: expired subscription (lifetime customer, not current)
    const s1p = await createPaidPayment({ user: seek1, plan: seekerPlan, amount: seekerPlan.price, verifiedAt: daysAgo(40) });
    await Subscription.create({
      user: seek1._id, plan: seekerPlan._id, userRole: 'seeker', status: 'expired',
      planSnapshot: { planId: seekerPlan._id, price: seekerPlan.price, currency: 'BDT', targetRole: 'seeker' },
      startDate: daysAgo(40), endDate: daysAgo(10), lastPayment: s1p.payment._id,
    });

    // seek2: active subscription
    const s2p = await createPaidPayment({ user: seek2, plan: seekerPlan, amount: seekerPlan.price, verifiedAt: daysAgo(4) });
    await Subscription.create({
      user: seek2._id, plan: seekerPlan._id, userRole: 'seeker', status: 'active',
      planSnapshot: { planId: seekerPlan._id, price: seekerPlan.price, currency: 'BDT', targetRole: 'seeker' },
      startDate: daysAgo(4), endDate: new Date(Date.now() + 26 * DAY_MS), lastPayment: s2p.payment._id,
    });

    // Cancelled subscription (no paid payment) + pending and failed payments must not count
    await Subscription.create({
      user: (await User.findOne({ email: 'old-emp@test.com' }))._id,
      plan: employerPlan._id, userRole: 'employer', status: 'cancelled', cancelledAt: daysAgo(2),
    });
    await Payment.create({
      user: seek1._id, subscription: new mongoose.Types.ObjectId(), transactionId: 'TXN-PENDING-ONLY',
      planSnapshot: { planId: seekerPlan._id, name: seekerPlan.name, slug: seekerPlan.slug, targetRole: 'seeker', price: seekerPlan.price, currency: 'BDT' },
      amount: seekerPlan.price, currency: 'BDT', status: 'pending',
    });
    await Payment.create({
      user: seek1._id, subscription: new mongoose.Types.ObjectId(), transactionId: 'TXN-FAILED-ONLY',
      planSnapshot: { planId: seekerPlan._id, name: seekerPlan.name, slug: seekerPlan.slug, targetRole: 'seeker', price: seekerPlan.price, currency: 'BDT' },
      amount: seekerPlan.price, currency: 'BDT', status: 'failed', failureReason: 'Gateway rejected',
    });

    const all = (await request(app).get('/api/admin/reports/premium-subscriptions?range=all').set('Authorization', auth(adminToken)).expect(200)).body.data;
    assert.equal(all.current.activeEmployers, 2);
    assert.equal(all.current.activeSeekers, 1);
    assert.equal(all.current.activeTotal, 3);
    assert.equal(all.current.employerSharePercentage, 66.7);
    assert.equal(all.lifetime.uniqueEmployers, 2);
    assert.equal(all.lifetime.uniqueSeekers, 2);
    assert.equal(all.lifetime.uniqueTotal, 4);
    assert.equal(all.lifetime.successfulPurchases, 5);
    assert.equal(all.lifetime.revenueBdt, 3 * employerPlan.price + 2 * seekerPlan.price);
    assert.equal(all.lifetime.statusCounts.active, 3);
    assert.equal(all.lifetime.expiredSubscriptions, 2);
    assert.equal(all.lifetime.cancelledSubscriptions, 1);
    assert.equal(all.lifetime.statusCounts.pending, 0);

    const seven = (await request(app).get('/api/admin/reports/premium-subscriptions?range=7d').set('Authorization', auth(adminToken)).expect(200)).body.data;
    assert.equal(seven.period.successfulPurchases, 4);
    assert.equal(seven.period.revenueBdt, 3 * employerPlan.price + seekerPlan.price);
    assert.equal(seven.period.growthTrend.length, 8);
    assert.equal(seven.current.activeTotal, 3);
    assert.equal(seven.lifetime.uniqueTotal, 4);
  });

  it('exports valid PDF and CSV reports filtered by the selected range', async () => {
    const csv7 = await request(app)
      .get('/api/admin/reports/export?range=7d&format=csv&report=both')
      .set('Authorization', auth(adminToken))
      .expect(200);
    assert.match(csv7.headers['content-disposition'], /attachment; filename="HireFlow-both-7d-/);
    assert.match(csv7.headers['content-type'], /text\/csv/);
    const csvText = csv7.text;
    assert.match(csvText, /HireFlow Admin Platform Analytics & Reports/);
    assert.match(csvText, /Date Range,Last 7 Days/);
    assert.match(csvText, /Total Registered Users \(Employers \+ Seekers\),4/);
    assert.match(csvText, /Total Successful Purchases,5/);
    assert.doesNotMatch(csvText, /Old Employer/);

    const csvAll = await request(app)
      .get('/api/admin/reports/export?range=all&format=csv&report=platform-usage')
      .set('Authorization', auth(adminToken))
      .expect(200);
    assert.match(csvAll.text, /Date Range,All Time/);
    assert.match(csvAll.text, /Total Registered Users \(Employers \+ Seekers\),6/);
    assert.doesNotMatch(csvAll.text, /Premium Subscription Analytics/);

    const pdf7 = await request(app)
      .get('/api/admin/reports/export?range=7d&format=pdf&report=both')
      .set('Authorization', auth(adminToken))
      .buffer(true)
      .parse((res, callback) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    assert.match(pdf7.headers['content-type'], /application\/pdf/);
    assert.equal(pdf7.body.subarray(0, 5).toString(), '%PDF-');
    const parser = new PDFParse({ data: pdf7.body });
    const parsed = await parser.getText();
    await parser.destroy();
    assert.match(parsed.text, /HIREFLOW/);
    assert.match(parsed.text, /Report 1: Platform Usage Analytics/);
    assert.match(parsed.text, /Report 2: Premium Subscription Analytics/);
    assert.match(parsed.text, /Date Range: Last 7 Days/);
    assert.match(parsed.text, /Total Premium Revenue/);
  });
});
