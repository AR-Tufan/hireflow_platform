import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;
let app;
let User;
let adminToken;
let seekerToken;
let employerToken;
let jobId;
let applicationId;
let seekerId;
let employerId;

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGO_URI = mongod.getUri();
  process.env.JWT_SECRET = 'test-secret';
  process.env.NODE_ENV = 'test';

  await mongoose.connect(process.env.MONGO_URI);
  const modules = await Promise.all([
    import('../src/app.js'),
    import('../src/models/User.js'),
    import('jsonwebtoken'),
  ]);
  app = modules[0].default;
  User = modules[1].default;
  const jwt = modules[2].default;

  const admin = await User.create({
    name: 'Admin',
    email: 'admin@test.com',
    password: 'password123',
    role: 'admin',
    verificationStatus: 'verified',
  });
  adminToken = jwt.sign({ id: admin._id, role: admin.role }, process.env.JWT_SECRET);
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

const auth = (token) => `Bearer ${token}`;

describe('HireFlow API smoke tests', () => {
  it('health and meta endpoints', async () => {
    const health = await request(app).get('/api/health').expect(200);
    assert.equal(health.body.status, 'ok');

    const meta = await request(app).get('/api/meta').expect(200);
    assert.ok(meta.body.data.categories.includes('IT & Software'));
    assert.ok(meta.body.data.jobTypes.includes('Full Time'));
  });

  it('registers a seeker and an employer', async () => {
    const seeker = await request(app)
      .post('/api/auth/register/seeker')
      .send({ name: 'Rahim Ahmed', email: 'rahim@test.com', password: 'password123', confirmPassword: 'password123' })
      .expect(201);
    seekerToken = seeker.body.data.token;
    seekerId = seeker.body.data.user._id;
    assert.equal(seeker.body.data.user.role, 'seeker');

    const employer = await request(app)
      .post('/api/auth/register/employer')
      .send({ companyName: 'Tech BD', email: 'hr@test.com', password: 'password123', confirmPassword: 'password123' })
      .expect(201);
    employerToken = employer.body.data.token;
    employerId = employer.body.data.user._id;
    assert.equal(employer.body.data.user.verificationStatus, 'pending');
  });

  it('rejects invalid login and validates registration', async () => {
    await request(app)
      .post('/api/auth/login')
      .send({ email: 'rahim@test.com', password: 'wrongpassword' })
      .expect(401);
    await request(app)
      .post('/api/auth/register/seeker')
      .send({ name: '', email: 'bad', password: '123' })
      .expect(400);
  });

  it('updates profile and resume', async () => {
    await request(app)
      .patch('/api/users/me')
      .set('Authorization', auth(seekerToken))
      .send({ name: 'Rahim Ahmed', phone: '+8801700000000', location: 'Dhaka' })
      .expect(200);
    await request(app)
      .put('/api/users/me/resume')
      .set('Authorization', auth(seekerToken))
      .send({ skills: ['React.js', 'JavaScript', 'Git'] })
      .expect(200);
  });

  it('employer updates company, verifies, and publishes a job', async () => {
    const company = await request(app)
      .put('/api/companies/me')
      .set('Authorization', auth(employerToken))
      .send({ website: 'www.techbd.com', about: 'Leading software company' })
      .expect(200);
    assert.equal(company.body.data.website, 'www.techbd.com');

    await request(app)
      .patch(`/api/admin/employers/${employerId}/verify`)
      .set('Authorization', auth(adminToken))
      .send({ status: 'verify' })
      .expect(200);

    const job = await request(app)
      .post('/api/jobs')
      .set('Authorization', auth(employerToken))
      .send({
        title: 'Senior React Developer',
        category: 'IT & Software',
        jobType: 'Full Time',
        location: 'Dhaka, BD',
        salary: 'à§³ 80,000 - 120,000',
        skills: 'React.js, JavaScript, Node.js',
        description: 'Build great products',
        applicationDeadline: new Date(Date.now() + 86400000).toISOString(),
      })
      .expect(201);
    jobId = job.body.data._id;
    assert.deepEqual(job.body.data.skills, ['React.js', 'JavaScript', 'Node.js']);
  });

  it('seeker searches jobs, applies, saves a job', async () => {
    const jobs = await request(app)
      .get('/api/jobs?q=React')
      .expect(200);
    assert.ok(jobs.body.data.length >= 1);

    const application = await request(app)
      .post(`/api/applications/apply/${jobId}`)
      .set('Authorization', auth(seekerToken))
      .send({ coverLetter: 'I am a great fit' })
      .expect(201);
    applicationId = application.body.data._id;
    assert.equal(application.body.data.matchScore, 67);

    await request(app)
      .post(`/api/applications/apply/${jobId}`)
      .set('Authorization', auth(seekerToken))
      .expect(400);

    await request(app)
      .post('/api/saved-jobs')
      .set('Authorization', auth(seekerToken))
      .send({ job: jobId })
      .expect(201);

    const saved = await request(app)
      .get('/api/saved-jobs')
      .set('Authorization', auth(seekerToken))
      .expect(200);
    assert.equal(saved.body.data.length, 1);
  });

  it('employer reviews applicants, shortlists, and schedules an interview', async () => {
    const applicants = await request(app)
      .get(`/api/jobs/${jobId}/applicants`)
      .set('Authorization', auth(employerToken))
      .expect(200);
    assert.equal(applicants.body.data.length, 1);
    assert.equal(applicants.body.meta.total, 1);

    await request(app)
      .patch(`/api/applications/${applicationId}/shortlist`)
      .set('Authorization', auth(employerToken))
      .expect(200);

    const notifications = await request(app)
      .get('/api/notifications')
      .set('Authorization', auth(seekerToken))
      .expect(200);
    assert.ok(notifications.body.data.some((n) => n.type === 'Application Update'));

    await request(app)
      .post('/api/interviews')
      .set('Authorization', auth(employerToken))
      .send({
        application: applicationId,
        dateTime: new Date(Date.now() + 172800000).toISOString(),
        platform: 'Google Meet',
      })
      .expect(201);

    const interviews = await request(app)
      .get('/api/interviews')
      .set('Authorization', auth(seekerToken))
      .expect(200);
    assert.equal(interviews.body.data.length, 1);
  });

  it('admin stats and role restrictions work', async () => {
    const stats = await request(app)
      .get('/api/admin/stats')
      .set('Authorization', auth(adminToken))
      .expect(200);
    assert.equal(stats.body.data.totalUsers, 3);
    assert.equal(stats.body.data.activeJobs, 1);

    await request(app)
      .get('/api/admin/stats')
      .set('Authorization', auth(seekerToken))
      .expect(403);

    await request(app).get('/api/users/me').expect(401);
  });

  it('admin employer list supports name search and pagination', async () => {
    const page = await request(app)
      .get('/api/admin/employers?page=1&limit=1')
      .set('Authorization', auth(adminToken))
      .expect(200);
    assert.equal(page.body.data.length, 1);
    assert.equal(page.body.meta.total, 1);
    assert.equal(page.body.meta.totalPages, 1);
    assert.equal(page.body.meta.limit, 1);

    const byName = await request(app)
      .get('/api/admin/employers?q=Tech&limit=10')
      .set('Authorization', auth(adminToken))
      .expect(200);
    assert.equal(byName.body.data.length, 1);
    assert.equal(byName.body.data[0].companyName, 'Tech BD');

    const noMatch = await request(app)
      .get('/api/admin/employers?q=NoSuchCompany&limit=10')
      .set('Authorization', auth(adminToken))
      .expect(200);
    assert.equal(noMatch.body.data.length, 0);

    await request(app)
      .get('/api/admin/employers')
      .set('Authorization', auth(seekerToken))
      .expect(403);
  });
});
