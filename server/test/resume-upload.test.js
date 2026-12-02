import assert from 'node:assert/strict';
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
let seekerToken;
let uploadedUrl;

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
    import('jsonwebtoken'),
  ]);
  app = modules[0].default;
  User = modules[1].default;
  const jwt = modules[2].default;

  const seeker = await User.create({
    name: 'CV Seeker',
    email: 'cv-seeker@test.com',
    password: 'password123',
    role: 'seeker',
  });
  seekerToken = jwt.sign({ id: seeker._id, role: seeker.role }, process.env.JWT_SECRET);
});

after(async () => {
  if (uploadedUrl) {
    await unlink(path.join(uploadDir, path.basename(uploadedUrl))).catch(() => {});
  }
  await mongoose.disconnect();
  await mongod.stop();
});

describe('Seeker resume upload and education', () => {
  it('uploads a PDF, stores its URL in the database, and serves the file', async () => {
    const response = await request(app)
      .post('/api/users/me/resume/upload')
      .set('Authorization', auth(seekerToken))
      .attach('resume', Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF'), {
        filename: 'my-cv.pdf',
        contentType: 'application/pdf',
      })
      .expect(200);

    assert.equal(response.body.success, true);
    assert.match(response.body.data.resumeUrl, /^\/uploads\/.*\.pdf$/);
    assert.equal(response.body.data.resumeFileName, 'my-cv.pdf');
    uploadedUrl = response.body.data.resumeUrl;

    const saved = await request(app)
      .get('/api/users/me/resume')
      .set('Authorization', auth(seekerToken))
      .expect(200);
    assert.equal(saved.body.data.resumeUrl, uploadedUrl);
    assert.ok(saved.body.data.resumeUploadedAt);

    const file = await request(app)
      .get('/api/users/me/resume/file')
      .set('Authorization', auth(seekerToken))
      .expect(200);
    assert.match(file.headers['content-type'], /application\/pdf/);
  });

  it('rejects files that are not PDFs', async () => {
    const response = await request(app)
      .post('/api/users/me/resume/upload')
      .set('Authorization', auth(seekerToken))
      .attach('resume', Buffer.from('not a pdf'), {
        filename: 'notes.txt',
        contentType: 'text/plain',
      })
      .expect(400);

    assert.match(response.body.message, /Only PDF files/);
  });

  it('saves edited education and skills to the database', async () => {
    const education = [
      {
        school: 'University of Dhaka',
        degree: 'B.Sc',
        field: 'Computer Science',
        startYear: '2019',
        endYear: '2023',
      },
    ];

    const response = await request(app)
      .put('/api/users/me/resume')
      .set('Authorization', auth(seekerToken))
      .send({ education, skills: ['React.js', 'Node.js'] })
      .expect(200);

    assert.equal(response.body.data.education.length, 1);
    assert.equal(response.body.data.education[0].school, 'University of Dhaka');
    assert.deepEqual(response.body.data.skills, ['React.js', 'Node.js']);

    const saved = await request(app)
      .get('/api/users/me/resume')
      .set('Authorization', auth(seekerToken))
      .expect(200);
    assert.equal(saved.body.data.education[0].degree, 'B.Sc');
    assert.equal(saved.body.data.resumeUrl, uploadedUrl);
    assert.ok(saved.body.data.education[0]._id);

    // Editing an existing entry sends its _id back; Mongoose must accept that round trip.
    const updatedEducation = saved.body.data.education.map((item) => ({
      ...item,
      degree: 'MSc',
    }));
    const resave = await request(app)
      .put('/api/users/me/resume')
      .set('Authorization', auth(seekerToken))
      .send({ education: updatedEducation })
      .expect(200);
    assert.equal(resave.body.data.education[0].degree, 'MSc');
    assert.equal(resave.body.data.education[0]._id, saved.body.data.education[0]._id);
  });
});
