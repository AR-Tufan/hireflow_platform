import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

const uploadDir = fileURLToPath(
  new URL(`../uploads/test-verification-${process.pid}-${Date.now()}/`, import.meta.url)
);
process.env.VERIFICATION_UPLOAD_DIR = uploadDir;

let mongod;
let app;
let User;
let Company;
let Notification;
let resolveDocumentFile;
let jwt;
let tokens = {};
let ids = {};
let uploadedDocumentId;
let uploadedStoredName;
let uploadedFilePath;

const auth = (token) => `Bearer ${token}`;
const validPdf = Buffer.from('%PDF-1.4\n%verification test\n%%EOF');
const validPng = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00,
]);

before(async () => {
  await mkdir(uploadDir, { recursive: true });
  mongod = await MongoMemoryServer.create();
  process.env.MONGO_URI = mongod.getUri();
  process.env.JWT_SECRET = 'verification-documents-secret';
  process.env.NODE_ENV = 'test';

  await mongoose.connect(process.env.MONGO_URI);
  const modules = await Promise.all([
    import('../src/app.js'),
    import('../src/models/User.js'),
    import('../src/models/Company.js'),
    import('../src/models/Notification.js'),
    import('../src/utils/verificationDocuments.js'),
    import('jsonwebtoken'),
  ]);
  app = modules[0].default;
  User = modules[1].default;
  Company = modules[2].default;
  Notification = modules[3].default;
  resolveDocumentFile = modules[4].resolveDocumentFile;
  jwt = modules[5].default;

  const admin = await User.create({
    name: 'Admin Reviewer',
    email: 'admin-review@test.com',
    password: 'password123',
    role: 'admin',
  });
  const seeker = await User.create({
    name: 'Job Seeker',
    email: 'seeker-review@test.com',
    password: 'password123',
    role: 'seeker',
  });
  const employer = await User.create({
    name: 'Primary Employer',
    email: 'primary-employer@test.com',
    password: 'password123',
    role: 'employer',
    companyName: 'Primary Co',
    verificationStatus: 'pending',
  });
  const otherEmployer = await User.create({
    name: 'Other Employer',
    email: 'other-employer@test.com',
    password: 'password123',
    role: 'employer',
    companyName: 'Other Co',
    verificationStatus: 'pending',
  });

  const company = await Company.create({
    name: 'Primary Co',
    owner: employer._id,
    industry: 'Technology & Software',
    location: 'Dhaka',
  });
  const otherCompany = await Company.create({
    name: 'Other Co',
    owner: otherEmployer._id,
    industry: 'Finance & Banking',
    location: 'Chattogram',
  });
  employer.company = company._id;
  otherEmployer.company = otherCompany._id;
  await employer.save({ validateBeforeSave: false });
  await otherEmployer.save({ validateBeforeSave: false });

  ids = {
    employer: String(employer._id),
    otherEmployer: String(otherEmployer._id),
    company: String(company._id),
    otherCompany: String(otherCompany._id),
  };

  for (const [key, user] of Object.entries({
    admin,
    seeker,
    employer,
    otherEmployer,
  })) {
    tokens[key] = jwt.sign({ id: user._id, role: user.role }, process.env.JWT_SECRET);
  }
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
  await rm(uploadDir, { recursive: true, force: true });
});

describe('Employer verification documents', () => {
  it('lets an employer upload a valid PDF without automatically verifying them', async () => {
    const beforeCompany = await Company.findById(ids.company);
    const beforeCount = beforeCompany.verificationDocuments.length;

    const response = await request(app)
      .post('/api/companies/me/verification-documents')
      .set('Authorization', auth(tokens.employer))
      .attach('document', validPdf, {
        filename: 'trade-license.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);

    assert.equal(response.body.success, true);
    const documents = response.body.data.verificationDocuments;
    assert.equal(documents.length, beforeCount + 1);

    const uploaded = documents[documents.length - 1];
    uploadedDocumentId = uploaded.id;
    assert.equal(uploaded.originalName, 'trade-license.pdf');
    assert.equal(uploaded.mimeType, 'application/pdf');
    assert.equal(uploaded.status, 'pending');
    assert.ok(uploaded.uploadedAt);
    assert.equal(uploaded.storedName, undefined);

    const stored = await Company.findById(ids.company);
    const storedDocument = stored.verificationDocuments.id(uploadedDocumentId);
    assert.ok(storedDocument);
    uploadedStoredName = storedDocument.storedName;
    uploadedFilePath = path.join(uploadDir, uploadedStoredName);
    assert.match(uploadedStoredName, /^[0-9a-f-]+\.pdf$/i);
    assert.equal(existsSync(uploadedFilePath), true);
    assert.equal(uploadedFilePath.startsWith(uploadDir), true);
    assert.equal(JSON.stringify(response.body).includes(uploadedStoredName), false);

    const employer = await User.findById(ids.employer);
    assert.equal(employer.verificationStatus, 'pending');
    assert.equal((await Company.findById(ids.company)).isVerified, false);
  });

  it('accepts a valid PNG document and rejects invalid MIME types or spoofed content', async () => {
    await request(app)
      .post('/api/companies/me/verification-documents')
      .set('Authorization', auth(tokens.employer))
      .attach('document', validPng, {
        filename: 'registration.png',
        contentType: 'image/png',
      })
      .expect(201);

    const invalidMime = await request(app)
      .post('/api/companies/me/verification-documents')
      .set('Authorization', auth(tokens.employer))
      .attach('document', Buffer.from('plain text'), {
        filename: 'notes.txt',
        contentType: 'text/plain',
      })
      .expect(400);
    assert.match(invalidMime.body.message, /PDF, JPG, JPEG and PNG/i);

    const spoofed = await request(app)
      .post('/api/companies/me/verification-documents')
      .set('Authorization', auth(tokens.employer))
      .attach('document', Buffer.from('this is not a real pdf'), {
        filename: 'fake.pdf',
        contentType: 'application/pdf',
      })
      .expect(400);
    assert.match(spoofed.body.message, /signature/i);
  });

  it('rejects oversized documents and unauthenticated or non-employer uploads', async () => {
    const oversized = Buffer.alloc(5 * 1024 * 1024 + 1, 0);
    const tooLarge = await request(app)
      .post('/api/companies/me/verification-documents')
      .set('Authorization', auth(tokens.employer))
      .attach('document', oversized, {
        filename: 'large.pdf',
        contentType: 'application/pdf',
      })
      .expect(400);
    assert.match(tooLarge.body.message, /5MB/i);

    await request(app)
      .post('/api/companies/me/verification-documents')
      .attach('document', validPdf, {
        filename: 'anonymous.pdf',
        contentType: 'application/pdf',
      })
      .expect(401);

    await request(app)
      .post('/api/companies/me/verification-documents')
      .set('Authorization', auth(tokens.seeker))
      .attach('document', validPdf, {
        filename: 'seeker.pdf',
        contentType: 'application/pdf',
      })
      .expect(403);

    await request(app)
      .post('/api/companies/me/verification-documents')
      .set('Authorization', auth(tokens.admin))
      .attach('document', validPdf, {
        filename: 'admin.pdf',
        contentType: 'application/pdf',
      })
      .expect(403);
  });

  it('serves an employer only their own documents with secure headers', async () => {
    const companyResponse = await request(app)
      .get('/api/companies/me')
      .set('Authorization', auth(tokens.employer))
      .expect(200);
    assert.equal(JSON.stringify(companyResponse.body).includes('storedName'), false);

    const preview = await request(app)
      .get(`/api/companies/me/verification-documents/${uploadedDocumentId}/file`)
      .set('Authorization', auth(tokens.employer))
      .expect(200);
    assert.match(preview.headers['content-type'], /application\/pdf/);
    assert.match(preview.headers['content-disposition'] || '', /inline/);
    assert.equal(preview.headers['x-content-type-options'], 'nosniff');
    assert.match(preview.headers['cache-control'] || '', /private, no-store/);

    const download = await request(app)
      .get(`/api/companies/me/verification-documents/${uploadedDocumentId}/file?download=true`)
      .set('Authorization', auth(tokens.employer))
      .expect(200);
    assert.match(download.headers['content-disposition'] || '', /attachment/);

    await request(app)
      .get(`/api/companies/me/verification-documents/${uploadedDocumentId}/file`)
      .set('Authorization', auth(tokens.otherEmployer))
      .expect(404);

    await request(app)
      .delete(`/api/companies/me/verification-documents/${uploadedDocumentId}`)
      .set('Authorization', auth(tokens.otherEmployer))
      .expect(404);
    assert.equal(existsSync(uploadedFilePath), true);
  });

  it('keeps private documents out of public/static paths and blocks traversal', async () => {
    const publicCompany = await request(app).get(`/api/companies/${ids.company}`).expect(200);
    assert.equal(publicCompany.body.data.verificationDocuments, undefined);

    const currentUser = await request(app)
      .get('/api/auth/me')
      .set('Authorization', auth(tokens.employer))
      .expect(200);
    assert.equal(currentUser.body.data.company.verificationDocuments, undefined);

    await request(app)
      .get(`/api/uploads/verification-documents/${uploadedStoredName}`)
      .expect(404);
    await request(app).get(`/uploads/verification-documents/${uploadedStoredName}`).expect(404);

    assert.throws(() => resolveDocumentFile('../../etc/passwd'), /Document not found/);
    assert.throws(() => resolveDocumentFile(`${uploadedStoredName}/../../secret.pdf`), /Document not found/);

    await request(app)
      .get(`/api/admin/employers/${ids.employer}/documents/..%2F..%2Fetc%2Fpasswd/file`)
      .set('Authorization', auth(tokens.admin))
      .expect(400);
  });

  it('allows admins, and only admins, to list and download submitted documents', async () => {
    const listing = await request(app)
      .get(`/api/admin/employers/${ids.employer}/documents`)
      .set('Authorization', auth(tokens.admin))
      .expect(200);

    assert.equal(listing.body.data.employer._id, ids.employer);
    assert.equal(listing.body.data.company.name, 'Primary Co');
    assert.equal(listing.body.data.documents.length, 2);
    assert.equal(listing.body.data.documents[0].storedName, undefined);
    assert.equal(JSON.stringify(listing.body).includes(uploadedStoredName), false);

    const documentId = listing.body.data.documents.find(
      (document) => document.originalName === 'trade-license.pdf'
    ).id;

    const preview = await request(app)
      .get(`/api/admin/employers/${ids.employer}/documents/${documentId}/file`)
      .set('Authorization', auth(tokens.admin))
      .expect(200);
    assert.match(preview.headers['content-type'], /application\/pdf/);
    assert.match(preview.headers['content-disposition'] || '', /inline/);

    const download = await request(app)
      .get(
        `/api/admin/employers/${ids.employer}/documents/${documentId}/file?download=true`
      )
      .set('Authorization', auth(tokens.admin))
      .expect(200);
    assert.match(download.headers['content-disposition'] || '', /attachment/);

    await request(app)
      .get(`/api/admin/employers/${ids.employer}/documents`)
      .set('Authorization', auth(tokens.seeker))
      .expect(403);
    await request(app)
      .get(`/api/admin/employers/${ids.employer}/documents`)
      .set('Authorization', auth(tokens.employer))
      .expect(403);
    await request(app).get(`/api/admin/employers/${ids.employer}/documents`).expect(401);
  });

  it('verifies and rejects the employer with document status and rejection reason sync', async () => {
    const documentBefore = await Company.findById(ids.company);
    assert.ok(documentBefore.verificationDocuments.length >= 2);

    const verified = await request(app)
      .patch(`/api/admin/employers/${ids.employer}/verify`)
      .set('Authorization', auth(tokens.admin))
      .send({ status: 'verify' })
      .expect(200);
    assert.equal(verified.body.data.verificationStatus, 'verified');
    assert.equal(verified.body.data.verificationRejectionReason, '');

    let employer = await User.findById(ids.employer);
    let company = await Company.findById(ids.company);
    assert.equal(employer.verificationStatus, 'verified');
    assert.equal(company.isVerified, true);
    assert.equal(
      company.verificationDocuments.every((document) => document.status === 'verified'),
      true
    );
    assert.equal(
      await Notification.countDocuments({ user: employer._id, title: 'Company Verified' }),
      1
    );

    const rejected = await request(app)
      .patch(`/api/admin/employers/${ids.employer}/verify`)
      .set('Authorization', auth(tokens.admin))
      .send({ status: 'reject', reason: 'Trade license has expired' })
      .expect(200);
    assert.equal(rejected.body.data.verificationStatus, 'rejected');
    assert.equal(rejected.body.data.verificationRejectionReason, 'Trade license has expired');

    employer = await User.findById(ids.employer);
    company = await Company.findById(ids.company);
    assert.equal(employer.verificationStatus, 'rejected');
    assert.equal(employer.verificationRejectionReason, 'Trade license has expired');
    assert.equal(company.isVerified, false);
    assert.equal(
      company.verificationDocuments.every(
        (document) =>
          document.status === 'rejected' &&
          document.rejectionReason === 'Trade license has expired'
      ),
      true
    );
    assert.equal(
      await Notification.countDocuments({ user: employer._id, title: 'Verification Rejected' }),
      1
    );

    await request(app)
      .patch(`/api/admin/employers/${ids.employer}/verify`)
      .set('Authorization', auth(tokens.employer))
      .send({ status: 'verify' })
      .expect(403);
  });

  it('lets an employer remove their own document and keeps the file gone', async () => {
    const companyBefore = await Company.findById(ids.company);
    const document = companyBefore.verificationDocuments.id(uploadedDocumentId);
    const storedName = document.storedName;

    const response = await request(app)
      .delete(`/api/companies/me/verification-documents/${uploadedDocumentId}`)
      .set('Authorization', auth(tokens.employer))
      .expect(200);

    assert.equal(
      response.body.data.verificationDocuments.some(
        (item) => item.id === uploadedDocumentId
      ),
      false
    );
    assert.equal(existsSync(path.join(uploadDir, storedName)), false);
  });

  it('removes stored verification files when the company is deleted', async () => {
    const company = await Company.findById(ids.company);
    assert.ok(company.verificationDocuments.length > 0);

    const filePaths = company.verificationDocuments.map((document) =>
      path.join(uploadDir, document.storedName)
    );
    assert.equal(filePaths.every((file) => existsSync(file)), true);

    await request(app)
      .delete(`/api/companies/${ids.company}`)
      .set('Authorization', auth(tokens.employer))
      .expect(200);

    assert.equal(await Company.findById(ids.company), null);
    assert.equal(filePaths.some((file) => existsSync(file)), false);
  });
});
