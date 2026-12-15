import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;
let app;
let User;
let adminToken;
let employerToken;
let employerId;
let jobId;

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
    email: 'admin@moderation.test.com',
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

describe('Employer job edit verification', () => {
  it('hides an edited job until an admin approves it', async () => {
    const employer = await request(app)
      .post('/api/auth/register/employer')
      .send({
        companyName: 'Moderation Co',
        email: 'hr@moderation.test.com',
        password: 'password123',
        confirmPassword: 'password123',
      })
      .expect(201);
    employerToken = employer.body.data.token;
    employerId = employer.body.data.user._id;

    await request(app)
      .patch(`/api/admin/employers/${employerId}/verify`)
      .set('Authorization', auth(adminToken))
      .send({ status: 'verify' })
      .expect(200);

    const created = await request(app)
      .post('/api/jobs')
      .set('Authorization', auth(employerToken))
      .send({ title: 'Original Title', skills: 'React.js, Node.js' })
      .expect(201);
    jobId = created.body.data._id;
    assert.equal(created.body.data.status, 'Active');

    const beforeEdit = await request(app).get('/api/jobs').expect(200);
    assert.ok(beforeEdit.body.data.some((job) => job._id === jobId));

    const edited = await request(app)
      .put(`/api/jobs/${jobId}`)
      .set('Authorization', auth(employerToken))
      .send({
        title: 'Updated Title',
        category: 'IT & Software',
        jobType: 'Full Time',
        location: 'Dhaka',
        skills: 'React.js, Node.js, MongoDB',
        description: 'Updated description',
      })
      .expect(200);
    assert.equal(edited.body.data.title, 'Updated Title');
    assert.equal(edited.body.data.status, 'Pending Review');

    const afterEdit = await request(app).get('/api/jobs').expect(200);
    assert.ok(!afterEdit.body.data.some((job) => job._id === jobId));
    assert.ok(!afterEdit.body.data.some((job) => job.title === 'Updated Title'));

    const mine = await request(app)
      .get('/api/jobs?mine=true')
      .set('Authorization', auth(employerToken))
      .expect(200);
    assert.ok(mine.body.data.some((job) => job._id === jobId));

    // Employers cannot publish the edited job directly.
    await request(app)
      .patch(`/api/jobs/${jobId}/status`)
      .set('Authorization', auth(employerToken))
      .send({ status: 'Active' })
      .expect(403);

    const approved = await request(app)
      .patch(`/api/admin/jobs/${jobId}/verify`)
      .set('Authorization', auth(adminToken))
      .send({ status: 'approve' })
      .expect(200);
    assert.equal(approved.body.data.status, 'Active');

    const afterApproval = await request(app).get('/api/jobs').expect(200);
    assert.ok(afterApproval.body.data.some((job) => job._id === jobId));

    const notifications = await request(app)
      .get('/api/notifications')
      .set('Authorization', auth(employerToken))
      .expect(200);
    assert.ok(notifications.body.data.some((item) => item.title === 'Job Sent for Verification'));
    assert.ok(notifications.body.data.some((item) => item.title === 'Job Verified'));

    // A rejection keeps the job hidden.
    await request(app)
      .put(`/api/jobs/${jobId}`)
      .set('Authorization', auth(employerToken))
      .send({ title: 'Second Edit', skills: 'React.js' })
      .expect(200);
    await request(app)
      .patch(`/api/admin/jobs/${jobId}/verify`)
      .set('Authorization', auth(adminToken))
      .send({ status: 'reject', reason: 'Please add a salary range' })
      .expect(200);

    const rejected = await request(app).get(`/api/jobs/${jobId}`).expect(200);
    assert.equal(rejected.body.data.status, 'Draft');
    const afterRejection = await request(app).get('/api/jobs').expect(200);
    assert.ok(!afterRejection.body.data.some((job) => job._id === jobId));
  });
});
