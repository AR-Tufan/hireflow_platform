import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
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
let jwt;
let tokens = {};
let ids = {};

const logoUploadDir = fileURLToPath(new URL('../uploads/logos/', import.meta.url));
const uploadedLogoFiles = new Set();
const auth = (token) => `Bearer ${token}`;

const PNG_IMAGE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z0Z8AAAAASUVORK5CYII=',
  'base64'
);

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
    import('jsonwebtoken'),
  ]);
  app = modules[0].default;
  User = modules[1].default;
  Company = modules[2].default;
  Job = modules[3].default;
  jwt = modules[4].default;

  const employerA = await User.create({
    name: 'Employer A',
    email: 'company-a@test.com',
    password: 'password123',
    role: 'employer',
    verificationStatus: 'verified',
    phone: '+8801700000001',
  });
  const employerB = await User.create({
    name: 'Employer B',
    email: 'company-b@test.com',
    password: 'password123',
    role: 'employer',
    verificationStatus: 'verified',
  });
  const pendingEmployer = await User.create({
    name: 'Pending Employer',
    email: 'company-pending@test.com',
    password: 'password123',
    role: 'employer',
    verificationStatus: 'pending',
  });
  const newEmployer = await User.create({
    name: 'New Employer',
    email: 'company-new@test.com',
    password: 'password123',
    role: 'employer',
    verificationStatus: 'verified',
  });
  const seeker = await User.create({
    name: 'Seeker',
    email: 'company-seeker@test.com',
    password: 'password123',
    role: 'seeker',
  });

  const companyA = await Company.create({
    name: 'Acme Testing',
    owner: employerA._id,
    industry: 'Technology & Software',
    location: 'Dhaka',
    isVerified: true,
  });
  const companyB = await Company.create({
    name: 'Other Testing',
    owner: employerB._id,
    industry: 'Finance & Banking',
    location: 'Chattogram',
  });
  const pendingCompany = await Company.create({
    name: 'Pending Testing',
    owner: pendingEmployer._id,
    industry: 'Technology & Software',
    location: 'Dhaka',
  });

  employerA.company = companyA._id;
  employerA.companyName = companyA.name;
  await employerA.save({ validateBeforeSave: false });
  employerB.company = companyB._id;
  employerB.companyName = companyB.name;
  await employerB.save({ validateBeforeSave: false });
  pendingEmployer.company = pendingCompany._id;
  pendingEmployer.companyName = pendingCompany.name;
  await pendingEmployer.save({ validateBeforeSave: false });

  ids = {
    employerA: String(employerA._id),
    employerB: String(employerB._id),
    pendingEmployer: String(pendingEmployer._id),
    newEmployer: String(newEmployer._id),
    seeker: String(seeker._id),
    companyA: String(companyA._id),
    companyB: String(companyB._id),
    pendingCompany: String(pendingCompany._id),
  };

  for (const [key, user] of Object.entries({
    employerA,
    employerB,
    pendingEmployer,
    newEmployer,
    seeker,
  })) {
    tokens[key] = jwt.sign({ id: user._id, role: user.role }, process.env.JWT_SECRET);
  }
});

after(async () => {
  for (const fileName of uploadedLogoFiles) {
    await unlink(path.join(logoUploadDir, fileName)).catch(() => {});
  }
  await mongoose.disconnect();
  await mongod.stop();
});

describe('Employer company profile', () => {
  it('requires authentication and an employer role', async () => {
    await request(app).get('/api/companies/me').expect(401);

    const res = await request(app)
      .get('/api/companies/me')
      .set('Authorization', auth(tokens.seeker))
      .expect(403);
    assert.match(res.body.message, /access denied/i);
  });

  it('returns only the logged-in employer company', async () => {
    const companyA = await request(app)
      .get('/api/companies/me')
      .set('Authorization', auth(tokens.employerA))
      .expect(200);
    assert.equal(companyA.body.data.name, 'Acme Testing');
    assert.equal(String(companyA.body.data.owner), ids.employerA);

    const companyB = await request(app)
      .get('/api/companies/me')
      .set('Authorization', auth(tokens.employerB))
      .expect(200);
    assert.equal(companyB.body.data.name, 'Other Testing');
    assert.equal(String(companyB.body.data.owner), ids.employerB);
  });

  it('updates supported profile fields and syncs the employer company name', async () => {
    const res = await request(app)
      .put('/api/companies/me')
      .set('Authorization', auth(tokens.employerA))
      .send({
        name: 'Acme Testing Updated',
        website: 'https://acme.example.com',
        industry: 'Information Technology',
        location: 'Dhaka, Bangladesh',
        size: '51-200',
        foundedYear: '2015',
        about: 'We build reliable software.',
        description: 'A full company description.',
        socialLinks: {
          linkedin: 'https://linkedin.com/company/acme',
          facebook: 'https://facebook.com/acme',
          twitter: 'https://x.com/acme',
        },
        // Privileged fields must be ignored by the update endpoint.
        owner: ids.employerB,
        isVerified: false,
        slug: 'hacked-slug',
      })
      .expect(200);

    assert.equal(res.body.data.name, 'Acme Testing Updated');
    assert.equal(res.body.data.website, 'https://acme.example.com');
    assert.equal(res.body.data.industry, 'Information Technology');
    assert.equal(res.body.data.location, 'Dhaka, Bangladesh');
    assert.equal(res.body.data.size, '51-200');
    assert.equal(res.body.data.foundedYear, '2015');
    assert.equal(res.body.data.about, 'We build reliable software.');
    assert.equal(res.body.data.description, 'A full company description.');
    assert.equal(res.body.data.socialLinks.linkedin, 'https://linkedin.com/company/acme');
    assert.equal(String(res.body.data.owner), ids.employerA);
    assert.equal(res.body.data.isVerified, true);
    assert.notEqual(res.body.data.slug, 'hacked-slug');

    const updatedUser = await User.findById(ids.employerA);
    assert.equal(updatedUser.companyName, 'Acme Testing Updated');
  });

  it('rejects invalid profile inputs', async () => {
    const website = await request(app)
      .put('/api/companies/me')
      .set('Authorization', auth(tokens.employerA))
      .send({ website: 'javascript:alert(1)' })
      .expect(400);
    assert.ok(website.body.details.some((item) => /valid website/i.test(item.message)));

    const year = await request(app)
      .put('/api/companies/me')
      .set('Authorization', auth(tokens.employerA))
      .send({ foundedYear: '1200' })
      .expect(400);
    assert.ok(year.body.details.some((item) => /founded year/i.test(item.message)));

    const name = await request(app)
      .put('/api/companies/me')
      .set('Authorization', auth(tokens.employerA))
      .send({ name: ' ' })
      .expect(400);
    assert.ok(name.body.details.some((item) => /company name is required/i.test(item.message)));
  });

  it('prevents an employer from updating or deleting another company', async () => {
    await request(app)
      .put(`/api/companies/${ids.companyB}`)
      .set('Authorization', auth(tokens.employerA))
      .send({ about: 'Should not be allowed' })
      .expect(403);

    await request(app)
      .delete(`/api/companies/${ids.companyB}`)
      .set('Authorization', auth(tokens.employerA))
      .expect(403);
  });

  it('lets a pending employer edit their profile but not publish jobs', async () => {
    const updated = await request(app)
      .put('/api/companies/me')
      .set('Authorization', auth(tokens.pendingEmployer))
      .send({ about: 'Pending employer profile update', isVerified: true })
      .expect(200);
    assert.equal(updated.body.data.about, 'Pending employer profile update');
    assert.equal(updated.body.data.isVerified, false);

    const publish = await request(app)
      .post('/api/jobs')
      .set('Authorization', auth(tokens.pendingEmployer))
      .send({
        title: 'Should Not Publish',
        description: 'Pending employers are blocked from publishing.',
        category: 'IT & Software',
        jobType: 'Full Time',
      })
      .expect(403);
    assert.match(publish.body.message, /pending verification/i);
  });

  it('creates a company without allowing privileged mass assignment', async () => {
    const created = await request(app)
      .post('/api/companies')
      .set('Authorization', auth(tokens.newEmployer))
      .send({
        name: 'New Company Profile',
        website: 'https://new-company.example.com',
        isVerified: true,
        owner: ids.employerB,
        slug: 'attacker-slug',
      })
      .expect(201);

    assert.equal(created.body.data.name, 'New Company Profile');
    assert.equal(String(created.body.data.owner), ids.newEmployer);
    assert.equal(created.body.data.isVerified, false);
    assert.notEqual(created.body.data.slug, 'attacker-slug');

    const myCompany = await request(app)
      .get('/api/companies/me')
      .set('Authorization', auth(tokens.newEmployer))
      .expect(200);
    assert.equal(myCompany.body.data.name, 'New Company Profile');
  });

  it('uploads, serves, and replaces a company logo', async () => {
    const firstUpload = await request(app)
      .post('/api/companies/me/logo')
      .set('Authorization', auth(tokens.employerA))
      .attach('logo', PNG_IMAGE, { filename: 'company-logo.png', contentType: 'image/png' })
      .expect(200);

    const firstLogo = firstUpload.body.data.logo;
    assert.match(firstLogo, /^\/uploads\/logos\/.+\.png$/);
    const firstFileName = path.basename(firstLogo);
    uploadedLogoFiles.add(firstFileName);

    const served = await request(app).get(`/api/companies/logo/${firstFileName}`).expect(200);
    assert.match(served.headers['content-type'], /image\/png/);
    assert.equal(served.headers['x-content-type-options'], 'nosniff');
    assert.ok(served.body.length > 0);

    const secondUpload = await request(app)
      .post('/api/companies/me/logo')
      .set('Authorization', auth(tokens.employerA))
      .attach('logo', PNG_IMAGE, { filename: 'company-logo-2.png', contentType: 'image/png' })
      .expect(200);

    const secondLogo = secondUpload.body.data.logo;
    assert.notEqual(secondLogo, firstLogo);
    uploadedLogoFiles.add(path.basename(secondLogo));
    assert.equal(existsSync(path.join(logoUploadDir, firstFileName)), false);
  });

  it('rejects invalid or missing logo files', async () => {
    const spoofed = await request(app)
      .post('/api/companies/me/logo')
      .set('Authorization', auth(tokens.employerA))
      .attach('logo', Buffer.from('this is not an image'), {
        filename: 'fake.png',
        contentType: 'image/png',
      })
      .expect(400);
    assert.match(spoofed.body.message, /not a valid/i);

    const wrongType = await request(app)
      .post('/api/companies/me/logo')
      .set('Authorization', auth(tokens.employerA))
      .attach('logo', Buffer.from('plain text'), { filename: 'note.txt', contentType: 'text/plain' })
      .expect(400);
    assert.match(wrongType.body.message, /only png, jpg, or webp/i);

    const tooLarge = await request(app)
      .post('/api/companies/me/logo')
      .set('Authorization', auth(tokens.employerA))
      .attach('logo', Buffer.alloc(2 * 1024 * 1024 + 1, 0xff), {
        filename: 'too-large.png',
        contentType: 'image/png',
      })
      .expect(400);
    assert.match(tooLarge.body.message, /logo must be 2MB or smaller/i);

    await request(app)
      .post('/api/companies/me/logo')
      .set('Authorization', auth(tokens.employerA))
      .expect(400);
  });

  it('removes a stored logo through the profile update endpoint', async () => {
    const current = await request(app)
      .get('/api/companies/me')
      .set('Authorization', auth(tokens.employerA))
      .expect(200);
    const logo = current.body.data.logo;
    assert.ok(logo);
    const fileName = path.basename(logo);

    const removed = await request(app)
      .put('/api/companies/me')
      .set('Authorization', auth(tokens.employerA))
      .send({ logo: '' })
      .expect(200);
    assert.equal(removed.body.data.logo, '');
    assert.equal(existsSync(path.join(logoUploadDir, fileName)), false);
  });

  it('prevents cross-company logo references and file removal', async () => {
    const otherUpload = await request(app)
      .post('/api/companies/me/logo')
      .set('Authorization', auth(tokens.employerB))
      .attach('logo', PNG_IMAGE, { filename: 'other-company.png', contentType: 'image/png' })
      .expect(200);

    const otherLogo = otherUpload.body.data.logo;
    const otherFileName = path.basename(otherLogo);
    uploadedLogoFiles.add(otherFileName);
    assert.match(otherLogo, new RegExp(`^/uploads/logos/${ids.companyB}-`));

    const foreignReference = await request(app)
      .put('/api/companies/me')
      .set('Authorization', auth(tokens.employerA))
      .send({ logo: otherLogo })
      .expect(400);
    assert.match(foreignReference.body.message, /your uploaded company logo/i);

    // Even if a foreign path was stored by older data, clearing this company's
    // logo must not delete the other company's file.
    await Company.updateOne({ _id: ids.companyA }, { $set: { logo: otherLogo } });
    await request(app)
      .put('/api/companies/me')
      .set('Authorization', auth(tokens.employerA))
      .send({ logo: '' })
      .expect(200);
    assert.equal(existsSync(path.join(logoUploadDir, otherFileName)), true);
  });

  it('protects logo uploads with authentication', async () => {
    await request(app)
      .post('/api/companies/me/logo')
      .attach('logo', PNG_IMAGE, { filename: 'company-logo.png', contentType: 'image/png' })
      .expect(401);
  });

  it('does not change the employer verification policy while editing the profile', async () => {
    const employer = await User.findById(ids.employerA);
    assert.equal(employer.verificationStatus, 'verified');

    const pending = await User.findById(ids.pendingEmployer);
    assert.equal(pending.verificationStatus, 'pending');

    const pendingCompany = await Company.findById(ids.pendingCompany);
    assert.equal(pendingCompany.isVerified, false);

    const pendingJobs = await Job.countDocuments({ postedBy: ids.pendingEmployer });
    assert.equal(pendingJobs, 0);
  });
});
