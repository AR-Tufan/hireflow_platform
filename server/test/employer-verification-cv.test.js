import assert from 'node:assert/strict';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;
let app;
let User;
let Company;
let Job;
let Application;
let jwt;
let tokens = {};
let ids = {};
let cvFileName;
let cvUrl;

const uploadDir = fileURLToPath(new URL('../uploads/', import.meta.url));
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
    import('../src/models/Company.js'),
    import('../src/models/Job.js'),
    import('../src/models/Application.js'),
    import('jsonwebtoken'),
  ]);
  app = modules[0].default;
  User = modules[1].default;
  Company = modules[2].default;
  Job = modules[3].default;
  Application = modules[4].default;
  jwt = modules[5].default;

  await mkdir(uploadDir, { recursive: true });
  cvFileName = `test-cv-${Date.now()}.pdf`;
  cvUrl = `/uploads/${cvFileName}`;
  await writeFile(path.join(uploadDir, cvFileName), Buffer.from('%PDF-1.4\n%test\n%%EOF'));

  const pendingEmployer = await User.create({
    name: 'Pending Employer',
    email: 'pending-employer@test.com',
    password: 'password123',
    role: 'employer',
    verificationStatus: 'pending',
  });
  const verifiedEmployer = await User.create({
    name: 'Verified Employer',
    email: 'verified-employer@test.com',
    password: 'password123',
    role: 'employer',
    verificationStatus: 'verified',
  });
  const otherEmployer = await User.create({
    name: 'Other Employer',
    email: 'other-employer@test.com',
    password: 'password123',
    role: 'employer',
    verificationStatus: 'verified',
  });
  const seeker = await User.create({
    name: 'Applicant',
    email: 'applicant@test.com',
    password: 'password123',
    role: 'seeker',
    resume: { resumeUrl: cvUrl, resumeFileName: 'applicant.pdf', skills: ['React'] },
  });
  const otherSeeker = await User.create({
    name: 'Other Seeker',
    email: 'other-seeker@test.com',
    password: 'password123',
    role: 'seeker',
  });
  const admin = await User.create({
    name: 'Admin',
    email: 'admin@test.com',
    password: 'password123',
    role: 'admin',
  });

  const company = await Company.create({
    name: 'Pending Co',
    owner: pendingEmployer._id,
    industry: 'Technology & Software',
    location: 'Dhaka',
  });
  pendingEmployer.company = company._id;
  pendingEmployer.companyName = company.name;
  await pendingEmployer.save({ validateBeforeSave: false });

  const verifiedCompany = await Company.create({
    name: 'Verified Co',
    owner: verifiedEmployer._id,
    industry: 'Technology & Software',
    location: 'Dhaka',
  });
  verifiedEmployer.company = verifiedCompany._id;
  verifiedEmployer.companyName = verifiedCompany.name;
  await verifiedEmployer.save({ validateBeforeSave: false });

  const job = await Job.create({
    title: 'Frontend Developer',
    company: company._id,
    companyName: company.name,
    postedBy: pendingEmployer._id,
    category: 'IT & Software',
    jobType: 'Full Time',
    location: 'Dhaka',
    status: 'Active',
    skills: ['React'],
  });

  const application = await Application.create({
    job: job._id,
    applicant: seeker._id,
    company: company._id,
    employer: pendingEmployer._id,
    status: 'Pending',
    resumeUrl: cvUrl,
  });

  ids = {
    application: String(application._id),
    job: String(job._id),
    pendingEmployer: String(pendingEmployer._id),
  };
  for (const [key, user] of Object.entries({ pendingEmployer, verifiedEmployer, otherEmployer, seeker, otherSeeker, admin })) {
    tokens[key] = jwt.sign({ id: user._id, role: user.role }, process.env.JWT_SECRET);
  }
});

after(async () => {
  if (cvFileName) await unlink(path.join(uploadDir, cvFileName)).catch(() => {});
  await mongoose.disconnect();
  await mongod.stop();
});

describe('Employer verification and secure CV access', () => {
  it('allows pending employer to access dashboard stats', async () => {
    const res = await request(app)
      .get('/api/users/me/employer-stats')
      .set('Authorization', auth(tokens.pendingEmployer))
      .expect(200);
    assert.equal(res.body.success, true);
  });

  it('allows pending employer to view applicants for their own job', async () => {
    const res = await request(app)
      .get(`/api/jobs/${ids.job}/applicants`)
      .set('Authorization', auth(tokens.pendingEmployer))
      .expect(200);
    assert.equal(res.body.success, true);
    assert.ok(Array.isArray(res.body.data));
  });

  it('allows pending employer to view applicant detail for own job', async () => {
    const res = await request(app)
      .get(`/api/applications/${ids.application}`)
      .set('Authorization', auth(tokens.pendingEmployer))
      .expect(200);
    assert.equal(res.body.data._id, ids.application);
  });

  it('allows pending employer to view and download applicant CV for own job', async () => {
    const view = await request(app)
      .get(`/api/users/applications/${ids.application}/resume`)
      .set('Authorization', auth(tokens.pendingEmployer))
      .expect(200);
    assert.match(view.headers['content-type'], /application\/pdf/);
    assert.match(view.headers['content-disposition'] || '', /inline/);

    const download = await request(app)
      .get(`/api/users/applications/${ids.application}/resume?download=true`)
      .set('Authorization', auth(tokens.pendingEmployer))
      .expect(200);
    assert.match(download.headers['content-disposition'] || '', /attachment/);
  });

  it('allows pending employer to shortlist and reject applicants', async () => {
    const shortlist = await request(app)
      .patch(`/api/applications/${ids.application}/shortlist`)
      .set('Authorization', auth(tokens.pendingEmployer))
      .expect(200);
    assert.equal(shortlist.body.data.status, 'Shortlisted');

    const reject = await request(app)
      .patch(`/api/applications/${ids.application}/reject`)
      .set('Authorization', auth(tokens.pendingEmployer))
      .expect(200);
    assert.equal(reject.body.data.status, 'Rejected');
  });

  it('blocks pending employer from publishing new jobs', async () => {
    const res = await request(app)
      .post('/api/jobs')
      .set('Authorization', auth(tokens.pendingEmployer))
      .send({ title: 'Should Fail', description: 'desc', category: 'IT & Software', jobType: 'Full Time' })
      .expect(403);
    assert.match(res.body.message, /pending verification/i);
  });

  it('allows verified employer full employer functionality for job publishing', async () => {
    const res = await request(app)
      .post('/api/jobs')
      .set('Authorization', auth(tokens.verifiedEmployer))
      .send({ title: 'Verified Job', description: 'desc', category: 'IT & Software', jobType: 'Full Time' })
      .expect(201);
    assert.equal(res.body.success, true);
  });

  it('rejects unauthorized employer access to another employer application CV', async () => {
    const res = await request(app)
      .get(`/api/users/applications/${ids.application}/resume`)
      .set('Authorization', auth(tokens.otherEmployer))
      .expect(403);
    assert.match(res.body.message, /not allowed/i);
  });

  it('allows applicant to access own CV and rejects other seekers', async () => {
    const own = await request(app)
      .get('/api/users/me/resume/file')
      .set('Authorization', auth(tokens.seeker))
      .expect(200);
    assert.match(own.headers['content-type'], /application\/pdf/);

    const other = await request(app)
      .get(`/api/users/applications/${ids.application}/resume`)
      .set('Authorization', auth(tokens.otherSeeker))
      .expect(403);
    assert.match(other.body.message, /not allowed/i);
  });

  it('allows admin to access CVs', async () => {
    const res = await request(app)
      .get(`/api/users/applications/${ids.application}/resume`)
      .set('Authorization', auth(tokens.admin))
      .expect(200);
    assert.match(res.headers['content-type'], /application\/pdf/);
  });

  it('rejects unauthenticated CV access', async () => {
    await request(app).get(`/api/users/applications/${ids.application}/resume`).expect(401);
  });
});
