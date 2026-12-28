import assert from 'node:assert/strict';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

import {
  callGeminiStructured,
  classifyGeminiError,
  resetGeminiState,
  setGeminiClient,
  validateCvAnalysisResponse,
} from '../src/services/gemini.service.js';
import {
  analyzeCvProfile,
  validateAndNormalizeAiSkills,
} from '../src/services/aiCvAnalysis.service.js';
import { env } from '../src/config/env.js';

const auth = (token) => `Bearer ${token}`;
const uploadDir = fileURLToPath(new URL('../uploads/', import.meta.url));

/** Minimal, dependency-free PDF generator with real selectable text. */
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

const CV_LINES = [
  'SKILLS',
  'JavaScript React.js Node.js MongoDB Express.js Docker TypeScript',
  'EXPERIENCE',
  'Senior Full Stack Developer at Acme. Built React and Node.js web services with MongoDB.',
  '6 years of professional software development experience.',
  'PROJECTS',
  'Ecommerce Platform: React.js, Node.js, MongoDB, Docker storefront.',
  'EDUCATION',
  'BSc in Computer Science, Dhaka University',
  'CERTIFICATIONS',
  'AWS Certified Developer',
];

const CV_ANALYSIS = {
  skills: ['JavaScript', 'React.js', 'Node.js', 'MongoDB', 'Express.js', 'Docker', 'TypeScript', 'Python'],
  programmingLanguages: ['JavaScript', 'TypeScript', 'Python'],
  frameworks: ['React.js', 'Node.js', 'Express.js'],
  databases: ['MongoDB'],
  tools: ['Docker'],
  yearsOfExperience: 6,
  experience: [
    {
      company: 'Acme',
      role: 'Senior Full Stack Developer',
      startDate: '2020',
      endDate: 'Present',
      description: 'Built React and Node.js web services with MongoDB.',
    },
  ],
  education: [{ school: 'Dhaka University', degree: 'BSc', field: 'Computer Science' }],
  projects: [
    { name: 'Ecommerce Platform', description: 'Storefront', skills: ['React.js', 'Node.js', 'MongoDB', 'Docker'] },
  ],
  certifications: [{ name: 'AWS Certified Developer', issuer: 'AWS', year: '' }],
  achievements: ['Led API migration'],
  summary: 'Full-stack developer with 6 years of web application experience.',
};

const MATCH_EVALUATION = {
  semanticRelevanceScore: 90,
  semanticRationale: 'Strong full-stack React and Node.js delivery matches the role.',
  relevantExperience: ['Senior Full Stack Developer at Acme'],
  relevantProjects: ['Ecommerce Platform'],
  matchedPreferredSkills: ['TypeScript', 'Docker'],
  summary: 'Well aligned full-stack candidate with evidenced React, Node.js and MongoDB delivery.',
  strengths: ['Hands-on MERN delivery', 'Docker experience'],
  improvementAreas: ['No explicit GraphQL experience'],
};

function createMockGemini({ onCall = () => {}, mode = 'ok' } = {}) {
  return {
    models: {
      list: async () => ({
        page: [{ name: mode === 'outdated' ? 'models/gemini-3.6-flash' : 'models/gemini-3.5-flash-lite' }],
      }),
      generateContent: async ({ model, contents, config }) => {
        onCall({ model, contents, config });
        if (mode === 'quota') {
          const error = new Error('429 Resource has been exhausted (e.g. check quota)');
          error.status = 429;
          throw error;
        }
        if (mode === 'invalid') {
          return { text: 'This is not JSON at all' };
        }
        if (mode === 'outdated' && model !== 'gemini-3.6-flash') {
          const error = new Error('404 models/gemini-2.0-flash is not found');
          error.status = 404;
          throw error;
        }
        const isCvAnalysis = Boolean(config?.responseSchema?.properties?.skills);
        return { text: JSON.stringify(isCvAnalysis ? CV_ANALYSIS : MATCH_EVALUATION) };
      },
    },
  };
}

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

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGO_URI = mongod.getUri();
  process.env.JWT_SECRET = 'gemini-ranking-test-secret';
  process.env.NODE_ENV = 'test';
  process.env.GEMINI_API_KEY = '';
  process.env.GEMINI_QUOTA_COOLDOWN_MS = '600000';
  process.env.GEMINI_MAX_CALLS_PER_MINUTE = '20';

  await mongoose.connect(process.env.MONGO_URI);
  const modules = await Promise.all([
    import('../src/app.js'),
    import('../src/models/User.js'),
    import('../src/models/Company.js'),
    import('../src/models/Job.js'),
    import('../src/models/Application.js'),
    import('../src/models/Subscription.js'),
    import('../src/models/SubscriptionPlan.js'),
    import('../src/services/plan.service.js'),
    import('jsonwebtoken'),
  ]);
  app = modules[0].default;
  User = modules[1].default;
  Company = modules[2].default;
  Job = modules[3].default;
  Application = modules[4].default;
  Subscription = modules[5].default;
  SubscriptionPlan = modules[6].default;
  planService = modules[7];
  jwt = modules[8].default;
  await mkdir(uploadDir, { recursive: true });
});

after(async () => {
  resetGeminiState();
  await mongoose.disconnect();
  await mongod.stop();
});

describe('Gemini service (mocked - no live API quota used)', () => {
  after(() => resetGeminiState());

  it('validates and normalises structured CV JSON, rejecting unsupported skills', () => {
    const parsed = validateCvAnalysisResponse({
      ...CV_ANALYSIS,
      yearsOfExperience: 999,
      skills: ['React', 'js', 'Mongo', 'Quantum Teleportation'],
    });
    assert.equal(parsed.yearsOfExperience, null);
    assert.deepEqual(parsed.tools, ['Docker']);

    const accepted = validateAndNormalizeAiSkills(
      ['React', 'Node', 'JS', 'Mongo', 'Quantum Teleportation', 'React.js'],
      'JavaScript React.js Node.js MongoDB Docker'
    );
    assert.deepEqual(accepted, ['React.js', 'Node.js', 'JavaScript', 'MongoDB']);
  });

  it('returns strict structured JSON and never leaks key or CV data in status', async () => {
    const calls = [];
    setGeminiClient(createMockGemini({ onCall: (call) => calls.push(call) }));
    const response = await callGeminiStructured({
      contents: 'CV_TEXT_START\nJavaScript React.js\nCV_TEXT_END',
      schema: { type: 'OBJECT', properties: { skills: { type: 'ARRAY' } } },
      validate: validateCvAnalysisResponse,
      label: 'unit-test',
    });
    assert.equal(response.ok, true);
    assert.equal(response.data.yearsOfExperience, 6);
    assert.equal(calls[0].config.responseMimeType, 'application/json');
    assert.equal(calls[0].config.responseSchema.type, 'OBJECT');
    const statusText = JSON.stringify(response);
    assert.doesNotMatch(statusText, /AIza|GEMINI_API_KEY/);
  });

  it('classifies quota, invalid JSON and retired model errors safely', async () => {
    assert.equal(classifyGeminiError({ status: 429, message: 'quota' }), 'quota_exceeded');
    assert.equal(classifyGeminiError({ status: 404, message: 'model not found' }), 'model_unavailable');
    assert.equal(classifyGeminiError({ status: 400, message: 'API key not valid' }), 'configuration');

    setGeminiClient(createMockGemini({ mode: 'quota' }));
    const quota = await callGeminiStructured({ contents: 'x', schema: {}, label: 'quota-test' });
    assert.equal(quota.ok, false);
    assert.equal(quota.code, 'quota_exceeded');

    // Cooldown prevents further calls for the configured window.
    const cooled = await callGeminiStructured({ contents: 'x', schema: {}, label: 'quota-test-3' });
    assert.equal(cooled.code, 'quota_exceeded');

    setGeminiClient(createMockGemini({ mode: 'invalid' }));
    const invalid = await callGeminiStructured({ contents: 'x', schema: {}, label: 'invalid-json-test' });
    assert.equal(invalid.ok, false);
    assert.equal(invalid.code, 'invalid_json');

    setGeminiClient(createMockGemini({ mode: 'outdated' }));
    const recovered = await callGeminiStructured({
      contents: 'x',
      schema: { type: 'OBJECT', properties: { skills: { type: 'ARRAY' } } },
      validate: validateCvAnalysisResponse,
      label: 'model-discovery-test',
    });
    assert.equal(recovered.ok, true);
    assert.equal(recovered.model, 'gemini-3.6-flash');
  });
});

describe('Gemini-backed ranking API (mocked)', () => {
  let employerToken;
  let otherEmployerToken;
  let businessEmployerToken;
  let seekerToken;
  let jobId;
  let applicationId;
  let cvFile;
  let freeJobId;
  let businessJobId;
  let proJobId;

  before(async () => {
    setGeminiClient(createMockGemini());

    const company = await Company.create({ name: 'AI Ranking Corp', owner: new mongoose.Types.ObjectId() });
    const otherCompany = await Company.create({
      name: 'Other AI Corp',
      owner: new mongoose.Types.ObjectId(),
    });
    const employer = await User.create({
      name: 'AI Employer',
      email: 'ai-employer@test.com',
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
      name: 'Other AI Employer',
      email: 'ai-other-employer@test.com',
      password: 'password123',
      role: 'employer',
      verificationStatus: 'verified',
      company: otherCompany._id,
    });
    const businessCompany = await Company.create({
      name: 'Business AI Corp',
      owner: new mongoose.Types.ObjectId(),
    });
    const businessEmployer = await User.create({
      name: 'Business AI Employer',
      email: 'ai-business-employer@test.com',
      password: 'password123',
      role: 'employer',
      verificationStatus: 'verified',
      company: businessCompany._id,
    });
    const employerBusiness = await SubscriptionPlan.findOne({
      slug: 'employer-business',
      targetRole: 'employer',
    });
    await Subscription.create({
      user: businessEmployer._id,
      plan: employerBusiness._id,
      userRole: 'employer',
      status: 'active',
      billingCycle: 'monthly',
      planSnapshot: {
        planId: employerBusiness._id,
        name: employerBusiness.name,
        slug: employerBusiness.slug,
        targetRole: employerBusiness.targetRole,
        price: employerBusiness.price,
        currency: employerBusiness.currency,
        billingCycle: employerBusiness.billingCycle,
        features: employerBusiness.features,
        aiCredits: employerBusiness.aiCredits,
      },
      startDate: new Date(),
      endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      activatedAt: new Date(),
      lastPayment: null,
      creditPeriodKey: '',
      creditsAllocated: 0,
    });
    await User.updateOne({ _id: businessEmployer._id }, { $set: { aiCredits: 500 } });
    employerToken = jwt.sign({ id: employer._id, role: employer.role }, env.jwtSecret);
    otherEmployerToken = jwt.sign({ id: otherEmployer._id, role: otherEmployer.role }, env.jwtSecret);
    businessEmployerToken = jwt.sign(
      { id: businessEmployer._id, role: businessEmployer.role },
      env.jwtSecret
    );

    const freeJob = await Job.create({
      title: 'Free Employer Job',
      company: otherCompany._id,
      companyName: otherCompany.name,
      postedBy: otherEmployer._id,
      status: 'Active',
    });
    freeJobId = freeJob._id;
    const businessJob = await Job.create({
      title: 'Business Employer Job',
      company: businessCompany._id,
      companyName: businessCompany.name,
      postedBy: businessEmployer._id,
      status: 'Active',
    });
    businessJobId = businessJob._id;
    const proJob = await Job.create({
      title: 'Pro Employer Job',
      company: company._id,
      companyName: company.name,
      postedBy: employer._id,
      status: 'Active',
      skills: ['JavaScript', 'React.js', 'Node.js', 'MongoDB', 'Express.js'],
      preferredSkills: ['TypeScript', 'Docker'],
    });
    proJobId = proJob._id;

    cvFile = `ai-cv-${Date.now()}.pdf`;
    await writeFile(path.join(uploadDir, cvFile), createPdf(CV_LINES));
    const seeker = await User.create({
      name: 'AI Candidate',
      email: 'ai-candidate@test.com',
      password: 'password123',
      role: 'seeker',
      resume: {
        skills: ['JavaScript'],
        resumeUrl: `/uploads/${cvFile}`,
        resumeFileName: 'ai-candidate.pdf',
        resumeUploadedAt: new Date(),
      },
    });
    seekerToken = jwt.sign({ id: seeker._id, role: seeker.role }, env.jwtSecret);

    const created = await request(app)
      .post('/api/jobs')
      .set('Authorization', auth(employerToken))
      .send({
        title: 'MERN Engineer',
        skills: 'JavaScript, React.js, Node.js, MongoDB, Express.js',
        preferredSkills: 'TypeScript, Docker',
        description: 'Build MERN web applications',
      })
      .expect(201);
    jobId = created.body.data._id;

    const application = await request(app)
      .post(`/api/applications/apply/${jobId}`)
      .set('Authorization', auth(seekerToken))
      .send({ coverLetter: 'Interested' })
      .expect(201);
    applicationId = application.body.data._id;
    await request(app)
      .post(`/api/applications/apply/${proJobId}`)
      .set('Authorization', auth(seekerToken))
      .send({ coverLetter: 'Interested in Pro job' })
      .expect(201);
  });

  after(async () => {
    resetGeminiState();
    await unlink(path.join(uploadDir, cvFile)).catch(() => {});
  });

  it('stores preferred skills on jobs and exposes AI insights in the ranking', async () => {
    const response = await request(app)
      .post(`/api/jobs/${jobId}/ranking/refresh`)
      .set('Authorization', auth(employerToken))
      .send({ ai: true })
      .expect(200);

    const row = response.body.data.find((item) => item.applicationId === applicationId);
    assert.ok(row);
    assert.equal(row.aiStatus, 'ok');
    assert.equal(row.semanticRelevance.available, true);
    assert.equal(row.semanticRelevance.score, 90);
    assert.match(row.aiSummary, /Well aligned full-stack candidate/);
    assert.deepEqual(row.strengths, ['Hands-on MERN delivery', 'Docker experience']);
    assert.deepEqual(row.preferredSkillsMatched, ['TypeScript', 'Docker']);
    assert.deepEqual(row.matchedSkills, ['JavaScript', 'React.js', 'Node.js', 'MongoDB', 'Express.js']);
    assert.ok(row.breakdown.some((item) => item.key === 'semantic'));
    assert.ok(row.explanation.includes('Overall score'));
    assert.equal(row.cvEndpoint, `/api/users/applications/${applicationId}/resume`);
    assert.equal(response.body.meta.ai.enabled, true);
    assert.doesNotMatch(JSON.stringify(response.body), /GEMINI_API_KEY|AIza/);
    assert.equal((await User.findOne({ email: 'ai-employer@test.com' })).aiCredits, 98);

    const candidate = await request(app)
      .get(`/api/jobs/${jobId}/ranking/${applicationId}`)
      .set('Authorization', auth(employerToken))
      .expect(200);
    assert.equal(candidate.body.data.applicationId, applicationId);
    assert.equal(candidate.body.data.aiStatus, 'ok');
  });

  it('blocks free AI ranking and allows Pro and Business AI ranking', async () => {
    await request(app)
      .get(`/api/jobs/${freeJobId}/ranking`)
      .set('Authorization', auth(otherEmployerToken))
      .expect(200);

    await request(app)
      .post(`/api/jobs/${freeJobId}/ranking/refresh`)
      .set('Authorization', auth(otherEmployerToken))
      .send({ ai: true })
      .expect(403);

    await request(app)
      .post(`/api/jobs/${proJobId}/ranking/refresh`)
      .set('Authorization', auth(employerToken))
      .send({ ai: true })
      .expect(200);

    await request(app)
      .post(`/api/jobs/${businessJobId}/ranking/refresh`)
      .set('Authorization', auth(businessEmployerToken))
      .send({ ai: true })
      .expect(200);
  });

  it('blocks AI ranking when the premium employer has insufficient credits', async () => {
    const employer = await User.findOne({ email: 'ai-employer@test.com' });
    await User.updateOne({ _id: employer._id }, { $set: { aiCredits: 1 } });

    await request(app)
      .post(`/api/jobs/${jobId}/ranking/refresh`)
      .set('Authorization', auth(employerToken))
      .send({ ai: true })
      .expect(403);

    assert.equal((await User.findById(employer._id)).aiCredits, 1);
    await User.updateOne({ _id: employer._id }, { $set: { aiCredits: 100 } });
  });

  it('reuses cached CV analysis and cached match evaluation on page refreshes', async () => {
    let calls = 0;
    setGeminiClient(createMockGemini({ onCall: () => { calls += 1; } }));

    const seeker = await User.findOne({ email: 'ai-candidate@test.com' });
    const profile = await analyzeCvProfile({ resume: seeker.resume });
    assert.equal(profile.aiAnalysis.status, 'ok');
    assert.equal(calls, 0, 'fresh Gemini CV profile must be reused without another API call');
    assert.deepEqual(profile.aiAnalysis.skills, [
      'JavaScript', 'React.js', 'Node.js', 'MongoDB', 'Express.js', 'Docker', 'TypeScript',
    ]);

    await request(app)
      .get(`/api/jobs/${jobId}/ranking`)
      .set('Authorization', auth(employerToken))
      .expect(200);
    assert.equal(calls, 0, 'ranking page refresh must not call Gemini');

    await request(app)
      .post(`/api/jobs/${jobId}/ranking/refresh`)
      .set('Authorization', auth(employerToken))
      .send({})
      .expect(200);
    assert.equal(calls, 0, 'local score recalculation must not call Gemini');

    await request(app)
      .post(`/api/jobs/${jobId}/ranking/refresh`)
      .set('Authorization', auth(employerToken))
      .send({ ai: true })
      .expect(200);
    await User.updateOne({ email: 'ai-employer@test.com' }, { $set: { aiCredits: 98 } });
    await request(app)
      .post(`/api/jobs/${jobId}/ranking/refresh`)
      .set('Authorization', auth(employerToken))
      .send({ ai: true })
      .expect(200);
    assert.equal(calls, 2, 'retry recomputes the AI evaluation but does not duplicate the charge');
    const employer = await User.findOne({ email: 'ai-employer@test.com' });
    assert.equal(employer.aiCredits, 98);
    assert.equal((await User.findById(employer._id)).aiCredits, 98);
  });

  it('keeps cached AI insights when a forced refresh hits Gemini quota limits', async () => {
    let calls = 0;
    setGeminiClient(createMockGemini({ onCall: () => { calls += 1; }, mode: 'quota' }));
    const response = await request(app)
      .post(`/api/jobs/${jobId}/ranking/refresh`)
      .set('Authorization', auth(employerToken))
      .send({ ai: true })
      .expect(200);

    assert.equal((await User.findOne({ email: 'ai-employer@test.com' })).aiCredits, 98);
    assert.ok(calls <= 1);
    const row = response.body.data.find((item) => item.applicationId === applicationId);
    assert.equal(row.aiStatus, 'ok', 'cached semantic evaluation survives quota failure');
    assert.equal(row.semanticRelevance.score, 90);
    assert.match(response.body.meta.notice, /quota|Gemini/i);
  });

  it('enforces authentication, role and ownership on all ranking endpoints', async () => {
    await request(app).get(`/api/jobs/${jobId}/ranking`).expect(401);
    await request(app)
      .get(`/api/jobs/${jobId}/ranking`)
      .set('Authorization', auth(seekerToken))
      .expect(403);
    await request(app)
      .get(`/api/jobs/${jobId}/ranking`)
      .set('Authorization', auth(otherEmployerToken))
      .expect(403);
    await request(app)
      .post(`/api/jobs/${jobId}/ranking/refresh`)
      .set('Authorization', auth(otherEmployerToken))
      .send({})
      .expect(403);
    await request(app)
      .get(`/api/jobs/${jobId}/ranking/${applicationId}`)
      .set('Authorization', auth(otherEmployerToken))
      .expect(403);
    await request(app)
      .get('/api/jobs/not-an-id/ranking')
      .set('Authorization', auth(employerToken))
      .expect(400);
  });

  it('gracefully falls back to local scoring for scanned or invalid PDFs', async () => {
    let calls = 0;
    setGeminiClient(createMockGemini({ onCall: () => { calls += 1; } }));
    const scannedFile = `ai-scanned-${Date.now()}.pdf`;
    await writeFile(path.join(uploadDir, scannedFile), createPdf(['']));

    try {
      const seeker = await User.create({
        name: 'Scanned CV Seeker',
        email: 'ai-scanned-seeker@test.com',
        password: 'password123',
        role: 'seeker',
        resume: {
          skills: ['JavaScript', 'Node.js'],
          resumeUrl: `/uploads/${scannedFile}`,
          resumeFileName: 'scanned.pdf',
          resumeUploadedAt: new Date(),
        },
      });
      const scannedToken = jwt.sign({ id: seeker._id, role: seeker.role }, env.jwtSecret);
      await request(app)
        .post(`/api/applications/apply/${jobId}`)
        .set('Authorization', auth(scannedToken))
        .send({})
        .expect(201);

      const response = await request(app)
        .get(`/api/jobs/${jobId}/ranking`)
        .set('Authorization', auth(employerToken))
        .expect(200);
      const row = response.body.data.find((item) => item.candidate === 'Scanned CV Seeker');
      assert.equal(row.aiStatus, 'skipped');
      assert.match(row.extraction.message, /scanned|image-based|very little/i);
      assert.equal(row.semanticRelevance.available, false);
      assert.ok(Number.isFinite(row.matchScore));
      assert.ok(row.explanation.includes('Overall score'));
      assert.equal(calls, 0, 'scanned CV must never be sent to Gemini');
    } finally {
      await unlink(path.join(uploadDir, scannedFile)).catch(() => {});
    }
  });
});
