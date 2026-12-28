import assert from 'node:assert/strict';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

const auth = (token) => `Bearer ${token}`;
const uploadDir = fileURLToPath(new URL('../uploads/', import.meta.url));

/** Minimal PDF with real selectable text (no external dependencies). */
function createPdf(lines) {
  const content = `BT /F1 12 Tf 72 720 Td 14 TL ${lines
    .map((line) => `(${String(line).replace(/([\\()])/g, '\\$1')}) Tj T*`)
    .join(' ')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index <= objects.length; index += 1) {
    pdf += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

const FIRST_CV_LINES = [
  'SKILLS',
  'JavaScript React.js Node.js MongoDB',
  'EXPERIENCE',
  'Full Stack Developer. Built React.js and Node.js applications with MongoDB.',
  '4 years of software development experience.',
];
const SECOND_CV_LINES = [
  'SKILLS',
  'JavaScript React.js Node.js MongoDB Docker Kubernetes',
  'EXPERIENCE',
  'Senior Full Stack Developer. Built React.js, Node.js, MongoDB and Kubernetes services.',
  '7 years of professional software development experience.',
  'PROJECTS',
  'Cloud Platform: Docker, Kubernetes, React.js, Node.js.',
  'EDUCATION',
  'BSc in Computer Science',
];

const CV_ANALYSIS = {
  skills: ['JavaScript', 'React.js', 'Node.js', 'MongoDB', 'Docker', 'Kubernetes'],
  programmingLanguages: ['JavaScript'],
  frameworks: ['React.js', 'Node.js'],
  databases: ['MongoDB'],
  tools: ['Docker', 'Kubernetes'],
  yearsOfExperience: 7,
  experience: [
    {
      company: 'Acme',
      role: 'Senior Full Stack Developer',
      startDate: '2019',
      endDate: 'Present',
      description: 'Built React.js, Node.js, MongoDB and Kubernetes services.',
    },
  ],
  education: [{ school: 'Dhaka University', degree: 'BSc', field: 'Computer Science' }],
  projects: [
    { name: 'Cloud Platform', description: 'Docker and Kubernetes', skills: ['Docker', 'Kubernetes'] },
  ],
  certifications: [],
  achievements: [],
  summary: 'Senior full-stack engineer with Kubernetes and Docker delivery.',
};

const MATCH_EVALUATION = {
  semanticRelevanceScore: 88,
  semanticRationale: 'Strong full-stack and container delivery.',
  relevantExperience: ['Senior Full Stack Developer'],
  relevantProjects: ['Cloud Platform'],
  matchedPreferredSkills: ['Docker'],
  summary: 'Well aligned candidate with evidenced React.js, Node.js and Docker skills.',
  strengths: ['Containerised delivery'],
  improvementAreas: [],
};

let mongod;
let app;
let User;
let Company;
let Job;
let Application;
let Subscription;
let SubscriptionPlan;
let planService;
let jwt;
let env;
let setGeminiClient;
let resetGeminiState;
let tokens = {};
let ids = {};
const createdFiles = [];
const geminiCalls = [];

async function writeCv(lines) {
  const fileName = `cv-retrieval-${Date.now()}-${Math.random().toString(16).slice(2)}.pdf`;
  await writeFile(path.join(uploadDir, fileName), createPdf(lines));
  createdFiles.push(fileName);
  return fileName;
}

function mockGeminiClient() {
  return {
    models: {
      list: async () => ({ page: [{ name: 'models/gemini-3.5-flash-lite' }] }),
      generateContent: async ({ model, contents, config }) => {
        geminiCalls.push({ model, contents, config });
        const isCvAnalysis = Boolean(config?.responseSchema?.properties?.skills);
        return { text: JSON.stringify(isCvAnalysis ? CV_ANALYSIS : MATCH_EVALUATION) };
      },
    },
  };
}

before(async () => {
  await mkdir(uploadDir, { recursive: true });
  mongod = await MongoMemoryServer.create();
  process.env.MONGO_URI = mongod.getUri();
  process.env.NODE_ENV = 'test';
  // Never use the real key in tests; all Gemini calls go to the mock client.
  process.env.GEMINI_API_KEY = '';

  await mongoose.connect(process.env.MONGO_URI);
  const modules = await Promise.all([
    import('../src/app.js'),
    import('../src/config/env.js'),
    import('../src/models/User.js'),
    import('../src/models/Company.js'),
    import('../src/models/Job.js'),
    import('../src/models/Application.js'),
    import('../src/models/Subscription.js'),
    import('../src/models/SubscriptionPlan.js'),
    import('../src/services/plan.service.js'),
    import('../src/services/gemini.service.js'),
    import('jsonwebtoken'),
  ]);
  app = modules[0].default;
  env = modules[1].env;
  User = modules[2].default;
  Company = modules[3].default;
  Job = modules[4].default;
  Application = modules[5].default;
  Subscription = modules[6].default;
  SubscriptionPlan = modules[7].default;
  planService = modules[8];
  ({ setGeminiClient, resetGeminiState } = modules[9]);
  jwt = modules[10].default;
  setGeminiClient(mockGeminiClient());

  const company = await Company.create({
    name: 'CV Retrieval Co',
    description: 'Test company',
    owner: new mongoose.Types.ObjectId(),
  });
  const employer = await User.create({
    name: 'CV Employer',
    email: 'cv-employer@test.com',
    password: 'password123',
    role: 'employer',
    verificationStatus: 'verified',
    company: company._id,
  });
  await planService.ensureDefaultPlans();
  const employerPro = await SubscriptionPlan.findOne({ slug: 'employer-pro', targetRole: 'employer' });
  await Subscription.create({
    user: employer._id,
    plan: employerPro._id,
    userRole: 'employer',
    status: 'active',
    billingCycle: 'monthly',
    planSnapshot: {
      planId: employerPro._id,
      name: employerPro.name,
      slug: employerPro.slug,
      targetRole: employerPro.targetRole,
      price: employerPro.price,
      currency: employerPro.currency,
      billingCycle: employerPro.billingCycle,
      features: employerPro.features,
      aiCredits: employerPro.aiCredits,
    },
    startDate: new Date(),
    endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    activatedAt: new Date(),
    lastPayment: null,
    creditPeriodKey: '',
    creditsAllocated: 0,
  });
  await User.updateOne({ _id: employer._id }, { $set: { aiCredits: 100 } });
  const otherEmployer = await User.create({
    name: 'Other CV Employer',
    email: 'cv-other-employer@test.com',
    password: 'password123',
    role: 'employer',
    verificationStatus: 'verified',
    company: company._id,
  });
  const admin = await User.create({
    name: 'CV Admin',
    email: 'cv-admin@test.com',
    password: 'password123',
    role: 'admin',
  });
  const seeker = await User.create({
    name: 'CV Seeker',
    email: 'cv-seeker@test.com',
    password: 'password123',
    role: 'seeker',
    resume: {
      skills: ['JavaScript'],
      resumeUploadedAt: new Date(Date.now() - 60 * 60 * 1000),
    },
  });
  const seekerPro = await SubscriptionPlan.findOne({ slug: 'seeker-pro', targetRole: 'seeker' });
  await Subscription.create({
    user: seeker._id,
    plan: seekerPro._id,
    userRole: 'seeker',
    status: 'active',
    billingCycle: 'monthly',
    planSnapshot: {
      planId: seekerPro._id,
      name: seekerPro.name,
      slug: seekerPro.slug,
      targetRole: seekerPro.targetRole,
      price: seekerPro.price,
      currency: seekerPro.currency,
      billingCycle: seekerPro.billingCycle,
      features: seekerPro.features,
      aiCredits: seekerPro.aiCredits,
    },
    startDate: new Date(),
    endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    activatedAt: new Date(),
    lastPayment: null,
    creditPeriodKey: '',
    creditsAllocated: 0,
  });
  await User.updateOne({ _id: seeker._id }, { $set: { aiCredits: 50 } });
  const otherSeeker = await User.create({
    name: 'Other CV Seeker',
    email: 'cv-other-seeker@test.com',
    password: 'password123',
    role: 'seeker',
  });

  for (const [key, user] of Object.entries({
    employer,
    otherEmployer,
    admin,
    seeker,
    otherSeeker,
  })) {
    tokens[key] = jwt.sign({ id: user._id, role: user.role }, env.jwtSecret);
  }
  ids = {
    company: String(company._id),
    employer: String(employer._id),
    seeker: String(seeker._id),
  };

  // Upload the first CV through the real upload endpoint, then apply.
  const firstFile = await writeCv(FIRST_CV_LINES);
  const firstUpload = await request(app)
    .post('/api/users/me/resume/upload')
    .set('Authorization', auth(tokens.seeker))
    .attach('resume', path.join(uploadDir, firstFile), { filename: 'first-cv.pdf', contentType: 'application/pdf' })
    .expect(200);
  ids.firstFile = path.basename(firstUpload.body.data.resumeUrl);
  assert.equal((await User.findById(seeker._id)).aiCredits, 48);

  const created = await request(app)
    .post('/api/jobs')
    .set('Authorization', auth(tokens.employer))
    .send({
      title: 'Full Stack Engineer',
      skills: 'JavaScript, React.js, Node.js, MongoDB, Docker',
      preferredSkills: 'Kubernetes',
      description: 'Build and deploy MERN applications with containers',
    })
    .expect(201);
  ids.job = created.body.data._id;

  const applied = await request(app)
    .post(`/api/applications/apply/${ids.job}`)
    .set('Authorization', auth(tokens.seeker))
    .send({ coverLetter: 'Interested' })
    .expect(201);
  ids.application = applied.body.data._id;

  // Replace the CV through the real upload endpoint. uploadResume removes the
  // old physical file; this reproduces the stale Application.resumeUrl problem.
  const secondFile = await writeCv(SECOND_CV_LINES);
  const secondUpload = await request(app)
    .post('/api/users/me/resume/upload')
    .set('Authorization', auth(tokens.seeker))
    .attach('resume', path.join(uploadDir, secondFile), { filename: 'second-cv.pdf', contentType: 'application/pdf' })
    .expect(200);
  ids.currentUrl = secondUpload.body.data.resumeUrl;
  ids.currentFile = path.basename(ids.currentUrl);
  assert.equal((await User.findById(seeker._id)).aiCredits, 46);

  // Legacy data: an application with an empty snapshot and another pointing at
  // an already-deleted CV file. Each seeker has their own current profile CV.
  const legacyFile = await writeCv(SECOND_CV_LINES);
  const legacyUrl = `/uploads/${legacyFile}`;
  const legacySeekers = await Promise.all(
    ['cv-legacy-empty@test.com', 'cv-legacy-stale@test.com'].map((email, index) =>
      User.create({
        name: `Legacy Seeker ${index + 1}`,
        email,
        password: 'password123',
        role: 'seeker',
        resume: {
          resumeUrl: legacyUrl,
          resumeFileName: 'legacy-cv.pdf',
        },
      })
    )
  );
  const legacyEmpty = await Application.create({
    job: ids.job,
    applicant: legacySeekers[0]._id,
    company: ids.company,
    employer: ids.employer,
    resumeUrl: '',
    status: 'Pending',
  });
  const legacyStale = await Application.create({
    job: ids.job,
    applicant: legacySeekers[1]._id,
    company: ids.company,
    employer: ids.employer,
    resumeUrl: `/uploads/6b20e5e3801dfa1cf2c0328a-1797325433425-5993e38d.pdf`,
    status: 'Pending',
  });
  ids.legacyEmpty = String(legacyEmpty._id);
  ids.legacyStale = String(legacyStale._id);
});

after(async () => {
  resetGeminiState();
  for (const fileName of createdFiles) {
    await unlink(path.join(uploadDir, fileName)).catch(() => {});
  }
  await mongoose.disconnect();
  await mongod.stop();
});

describe('Applicant CV file retrieval and ranking (regression)', () => {
  it('keeps free seeker CV upload local without invoking premium Gemini analysis', async () => {
    geminiCalls.length = 0;
    const file = await writeCv(['SKILLS', 'JavaScript Node.js']);
    const response = await request(app)
      .post('/api/users/me/resume/upload')
      .set('Authorization', auth(tokens.otherSeeker))
      .attach('resume', path.join(uploadDir, file), { filename: 'free-cv.pdf', contentType: 'application/pdf' })
      .expect(200);

    assert.equal(geminiCalls.length, 0);
    assert.match(response.body.message, /Premium AI review is available|uploaded successfully/i);
    assert.ok(response.body.data.resumeUrl);
  });

  it('serves the current profile CV through the secure application endpoint after a CV replacement', async () => {
    const me = await request(app)
      .get('/api/users/me/resume')
      .set('Authorization', auth(tokens.seeker))
      .expect(200);
    assert.equal(me.body.data.resumeUrl, ids.currentUrl);

    const ownFile = await request(app)
      .get('/api/users/me/resume/file')
      .set('Authorization', auth(tokens.seeker))
      .expect(200);
    assert.match(ownFile.headers['content-type'], /application\/pdf/);

    // The old physical file was deleted by uploadResume.
    await assert.rejects(readFile(path.join(uploadDir, ids.firstFile)));

    const employerView = await request(app)
      .get(`/api/users/applications/${ids.application}/resume`)
      .set('Authorization', auth(tokens.employer))
      .expect(200);
    assert.match(employerView.headers['content-type'], /application\/pdf/);
    assert.match(employerView.headers['content-disposition'] || '', /inline/);
    assert.equal(employerView.body.toString('ascii', 0, 5), '%PDF-');

    const employerDownload = await request(app)
      .get(`/api/users/applications/${ids.application}/resume?download=true`)
      .set('Authorization', auth(tokens.employer))
      .expect(200);
    assert.match(employerDownload.headers['content-disposition'] || '', /attachment/);
    assert.equal(employerDownload.body.toString('base64'), employerView.body.toString('base64'));

    const applicantView = await request(app)
      .get(`/api/users/applications/${ids.application}/resume`)
      .set('Authorization', auth(tokens.seeker))
      .expect(200);
    assert.equal(applicantView.body.toString('base64'), employerView.body.toString('base64'));
  });

  it('resolves legacy applications with empty or deleted CV snapshots to the stored profile CV', async () => {
    for (const applicationId of [ids.legacyEmpty, ids.legacyStale]) {
      const res = await request(app)
        .get(`/api/users/applications/${applicationId}/resume`)
        .set('Authorization', auth(tokens.employer))
        .expect(200);
      assert.match(res.headers['content-type'], /application\/pdf/);
      assert.equal(res.body.toString('ascii', 0, 5), '%PDF-');
    }

    const adminView = await request(app)
      .get(`/api/users/applications/${ids.legacyStale}/resume`)
      .set('Authorization', auth(tokens.admin))
      .expect(200);
    assert.equal(adminView.body.toString('ascii', 0, 5), '%PDF-');

    await request(app).get(`/api/users/applications/${ids.legacyStale}/resume`).expect(401);
    await request(app)
      .get(`/api/users/applications/${ids.legacyStale}/resume`)
      .set('Authorization', auth(tokens.otherEmployer))
      .expect(403);
    await request(app)
      .get(`/api/users/applications/${ids.legacyStale}/resume`)
      .set('Authorization', auth(tokens.otherSeeker))
      .expect(403);
  });

  it('passes extracted PDF text from the resolved CV to Gemini during ranking and refresh', async () => {
    geminiCalls.length = 0;
    const response = await request(app)
      .post(`/api/jobs/${ids.job}/ranking/refresh`)
      .set('Authorization', auth(tokens.employer))
      .send({ ai: true })
      .expect(200);

    const rows = response.body.data;
    assert.ok(rows.length >= 3);
    assert.ok(
      rows.every((row) =>
        row.cvEndpoint.startsWith(`/api/users/applications/${row.applicationId}/resume`)
      )
    );
    assert.ok(!JSON.stringify(response.body).includes('/uploads/'));

    const row = rows.find((item) => item.applicationId === ids.application);
    assert.ok(row);
    assert.equal(row.hasCv, true);
    assert.equal(row.extraction.status, 'ok');
    assert.match(row.extraction.message, /extracted/i);
    assert.equal(row.aiStatus, 'ok');
    assert.equal(row.aiSummary, MATCH_EVALUATION.summary);
    assert.ok(row.breakdown.some((item) => item.key === 'semantic'));

    const cvAnalysisCalls = geminiCalls.filter((call) =>
      Boolean(call.config?.responseSchema?.properties?.skills)
    );
    assert.ok(cvAnalysisCalls.length >= 1, 'Gemini CV analysis must run on the resolved PDF');
    const analyzedText = String(cvAnalysisCalls[0].contents);
    assert.match(analyzedText, /Kubernetes/);
    assert.match(analyzedText, /7 years of professional software development experience/);
    assert.doesNotMatch(analyzedText, /4 years of software development experience/);

    // Fetching the secure CV endpoint for this candidate must still succeed.
    await request(app)
      .get(row.cvEndpoint)
      .set('Authorization', auth(tokens.employer))
      .expect(200);

    const refreshed = await request(app)
      .post(`/api/jobs/${ids.job}/ranking/refresh`)
      .set('Authorization', auth(tokens.employer))
      .send({ ai: true })
      .expect(200);
    assert.equal(refreshed.body.meta.ai.enabled, true);
    const refreshedRow = refreshed.body.data.find((item) => item.applicationId === ids.application);
    assert.equal(refreshedRow.aiStatus, 'ok');
    assert.equal(refreshedRow.semanticRelevance.score, MATCH_EVALUATION.semanticRelevanceScore);
  });

  it('reports CV retrieval failure without calling Gemini after CV deletion', async () => {
    geminiCalls.length = 0;
    await request(app)
      .delete('/api/users/me/resume')
      .set('Authorization', auth(tokens.seeker))
      .expect(200);

    const missing = await request(app)
      .get(`/api/users/applications/${ids.application}/resume`)
      .set('Authorization', auth(tokens.employer))
      .expect(404);
    assert.match(missing.body.message, /No CV uploaded|CV file not found/i);

    const ranking = await request(app)
      .get(`/api/jobs/${ids.job}/ranking`)
      .set('Authorization', auth(tokens.employer))
      .expect(200);
    const row = ranking.body.data.find((item) => item.applicationId === ids.application);
    assert.equal(row.hasCv, false);
    // This application's CV was deleted, so it must not have AI analysis.
    // (Other applications with valid CVs may still trigger Gemini calls.)
    assert.equal(row.aiStatus, 'skipped', 'application without CV should have skipped AI status');
  });
});
