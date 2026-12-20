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
let Application;
let Job;
let jwt;

const auth = (token) => `Bearer ${token}`;
const tokenFor = (user) => jwt.sign({ id: user._id, role: user.role }, process.env.JWT_SECRET);
const uploadDir = fileURLToPath(new URL('../uploads/', import.meta.url));

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGO_URI = mongod.getUri();
  process.env.JWT_SECRET = 'ranking-test-secret';
  process.env.NODE_ENV = 'test';

  await mongoose.connect(process.env.MONGO_URI);
  const modules = await Promise.all([
    import('../src/app.js'),
    import('../src/models/User.js'),
    import('../src/models/Company.js'),
    import('../src/models/Application.js'),
    import('../src/models/Job.js'),
    import('jsonwebtoken'),
  ]);
  app = modules[0].default;
  User = modules[1].default;
  Company = modules[2].default;
  Application = modules[3].default;
  Job = modules[4].default;
  jwt = modules[5].default;
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('Job ranking API', () => {
  let employerToken;
  let otherEmployerToken;
  let seekerToken;
  let jobId;
  let emptySkillsJobId;
  let job;

  before(async () => {
    const company = await Company.create({ name: 'Ranking Corp', owner: new mongoose.Types.ObjectId() });
    const otherCompany = await Company.create({
      name: 'Other Corp',
      owner: new mongoose.Types.ObjectId(),
    });
    const employer = await User.create({
      name: 'Employer One',
      email: 'employer-ranking@test.com',
      password: 'password123',
      role: 'employer',
      verificationStatus: 'verified',
      company: company._id,
    });
    const otherEmployer = await User.create({
      name: 'Employer Two',
      email: 'employer-other@test.com',
      password: 'password123',
      role: 'employer',
      verificationStatus: 'verified',
      company: otherCompany._id,
    });
    employerToken = tokenFor(employer);
    otherEmployerToken = tokenFor(otherEmployer);

    const seeker = await User.create({
      name: 'Skillful Seeker',
      email: 'seeker-ranking@test.com',
      password: 'password123',
      role: 'seeker',
      resume: {
        skills: ['JavaScript', 'React', 'Node', 'Mongo', 'Git'],
        experience: [{ role: 'Developer', description: 'Built features with React and Node.js' }],
        projects: [{ name: 'Storefront', description: 'React application' }],
        resumeUrl: '/uploads/missing-cv.pdf',
        resumeFileName: 'missing-cv.pdf',
      },
    });
    const partialSeeker = await User.create({
      name: 'Partial Seeker',
      email: 'seeker-partial@test.com',
      password: 'password123',
      role: 'seeker',
      resume: { skills: ['JavaScript', 'HTML', 'CSS'] },
    });
    const noSkillSeeker = await User.create({
      name: 'Unrelated Seeker',
      email: 'seeker-none@test.com',
      password: 'password123',
      role: 'seeker',
      resume: { skills: ['Accounting'] },
    });
    seekerToken = tokenFor(noSkillSeeker);

    const created = await request(app)
      .post('/api/jobs')
      .set('Authorization', auth(employerToken))
      .send({
        title: 'MERN Developer',
        skills: 'JavaScript, React.js, Node.js, MongoDB, Express.js',
        description: 'Build web applications',
      })
      .expect(201);
    jobId = created.body.data._id;
    job = await Job.findById(jobId);

    const emptyJob = await request(app)
      .post('/api/jobs')
      .set('Authorization', auth(employerToken))
      .send({ title: 'Open Role', skills: '', description: 'No required skills' })
      .expect(201);
    emptySkillsJobId = emptyJob.body.data._id;

    for (const user of [seeker, partialSeeker, noSkillSeeker]) {
      await request(app)
        .post(`/api/applications/apply/${jobId}`)
        .set('Authorization', auth(tokenFor(user)))
        .send({ coverLetter: 'Interested' })
        .expect(201);
      await request(app)
        .post(`/api/applications/apply/${emptySkillsJobId}`)
        .set('Authorization', auth(tokenFor(user)))
        .send({})
        .expect(201);
    }
  });

  it('ranks only applicants of the selected job with transparent details', async () => {
    const response = await request(app)
      .get(`/api/jobs/${jobId}/ranking`)
      .set('Authorization', auth(employerToken))
      .expect(200);

    const ranked = response.body.data;
    assert.equal(ranked.length, 3);
    assert.deepEqual(
      ranked.map((row) => row.matchScore),
      [...ranked.map((row) => row.matchScore)].sort((a, b) => b - a)
    );
    assert.equal(ranked[0].candidate, 'Skillful Seeker');
    assert.equal(ranked[0].skillMatch, 80);
    assert.deepEqual(ranked[0].matchedSkills, ['JavaScript', 'React.js', 'Node.js', 'MongoDB']);
    assert.deepEqual(ranked[0].missingSkills, ['Express.js']);
    assert.ok(ranked[0].explanation.includes('Overall score'));
    assert.equal(ranked[0].breakdown.length, 3);
    assert.ok(ranked[0].cvEndpoint.includes('/api/users/applications/'));
    assert.equal(ranked[2].skillMatch, 0);

    const otherJob = await request(app)
      .get(`/api/jobs/${emptySkillsJobId}/ranking`)
      .set('Authorization', auth(employerToken))
      .expect(200);
    assert.ok(
      otherJob.body.data.every(
        (row) => row.skillMatch === 100 && Number.isFinite(row.matchScore)
      )
    );
  });

  it('persists extraction state and does not recalculate unchanged rankings', async () => {
    const seekerId = (await User.findOne({ email: 'seeker-ranking@test.com' }))._id;
    const before = await Application.findOne({ job: jobId, applicant: seekerId });
    const calculatedAt = before.ranking.calculatedAt;

    await request(app)
      .get(`/api/jobs/${jobId}/ranking`)
      .set('Authorization', auth(employerToken))
      .expect(200);
    const after = await Application.findById(before._id);
    assert.equal(after.ranking.calculatedAt.toISOString(), calculatedAt.toISOString());
    assert.equal(after.ranking.extraction.status, 'missing');

    const forced = await request(app)
      .get(`/api/jobs/${jobId}/ranking?force=true`)
      .set('Authorization', auth(employerToken))
      .expect(200);
    assert.equal(forced.body.data.length, 3);
  });

  it('recalculates when job requirements change', async () => {
    job.skills = ['JavaScript'];
    await job.save({ validateBeforeSave: false });
    const response = await request(app)
      .get(`/api/jobs/${jobId}/ranking`)
      .set('Authorization', auth(employerToken))
      .expect(200);
    assert.ok(response.body.data.every((row) => row.skillMatch === 100 || row.skillMatch === 0));
    assert.equal(response.body.data.find((row) => row.candidate === 'Partial Seeker').skillMatch, 100);
  });

  it('enforces employer ownership and authentication', async () => {
    await request(app).get(`/api/jobs/${jobId}/ranking`).expect(401);
    await request(app)
      .get(`/api/jobs/${jobId}/ranking`)
      .set('Authorization', auth(seekerToken))
      .expect(403);
    await request(app)
      .get(`/api/jobs/${jobId}/ranking`)
      .set('Authorization', auth(otherEmployerToken))
      .expect(403);
  });

  it('returns a not-found error for an unknown job', async () => {
    const missingId = new mongoose.Types.ObjectId();
    await request(app)
      .get(`/api/jobs/${missingId}/ranking`)
      .set('Authorization', auth(employerToken))
      .expect(404);
  });

  it('preserves the currency marker when a job salary is posted', async () => {
    const withTk = await request(app)
      .post('/api/jobs')
      .set('Authorization', auth(employerToken))
      .send({ title: 'Salary Tk Role', salary: 'Tk 20,000 - 30,000', skills: '' })
      .expect(201);
    assert.equal(withTk.body.data.salary, 'Tk 20,000 - 30,000');

    const bare = await request(app)
      .post('/api/jobs')
      .set('Authorization', auth(employerToken))
      .send({ title: 'Salary Bare Role', salary: '40,000 - 50,000', skills: '' })
      .expect(201);
    assert.equal(bare.body.data.salary, '৳ 40,000 - 50,000');
  });

  it('lets the job owner view an applicant CV even without a stored employer field', async () => {
    const fileName = `ranking-cv-${Date.now()}.pdf`;
    const resumeUrl = `/uploads/${fileName}`;
    await mkdir(uploadDir, { recursive: true });
    await writeFile(path.join(uploadDir, fileName), Buffer.from('%PDF-1.4\n%ranking test\n%%EOF'));

    try {
      const seekerId = (await User.findOne({ email: 'seeker-ranking@test.com' }))._id;
      await User.updateOne(
        { _id: seekerId },
        { $set: { 'resume.resumeUrl': resumeUrl, 'resume.resumeFileName': 'seeker.pdf' } }
      );
      await Application.updateOne(
        { job: jobId, applicant: seekerId },
        { $set: { resumeUrl }, $unset: { employer: '' } }
      );
      const application = await Application.findOne({ job: jobId, applicant: seekerId });

      await request(app)
        .get(`/api/users/applications/${application._id}/resume`)
        .set('Authorization', auth(employerToken))
        .expect(200);

      await request(app)
        .get(`/api/users/applications/${application._id}/resume`)
        .set('Authorization', auth(otherEmployerToken))
        .expect(403);
    } finally {
      await unlink(path.join(uploadDir, fileName)).catch(() => {});
    }
  });
});
