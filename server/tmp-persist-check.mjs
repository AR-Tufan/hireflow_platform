import assert from 'node:assert/strict';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import mongoose from 'mongoose';
import request from 'supertest';
import { connectDB } from './src/config/db.js';

await connectDB();
const { default: app } = await import('./src/app.js');
const { default: User } = await import('./src/models/User.js');

const email = `persist-check-${Date.now()}@test.com`;
const password = 'password123';
const auth = (token) => `Bearer ${token}`;

try {
  await request(app)
    .post('/api/auth/register/seeker')
    .send({ name: 'Persist Check', email, password, confirmPassword: password })
    .expect(201);

  const firstLogin = await request(app).post('/api/auth/login').send({ email, password }).expect(200);
  const token = firstLogin.body.data.token;

  const uploaded = await request(app)
    .post('/api/users/me/resume/upload')
    .set('Authorization', auth(token))
    .attach('resume', Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF'), {
      filename: 'persist-check.pdf',
      contentType: 'application/pdf',
    })
    .expect(200);

  await request(app)
    .put('/api/users/me/resume')
    .set('Authorization', auth(token))
    .send({
      skills: ['PersistSkill'],
      education: [{ school: 'Persist University', degree: 'B.Sc', field: 'CSE', startYear: '2020', endYear: '2024' }],
    })
    .expect(200);

  // Simulate logout (token discarded) followed by a fresh login.
  const secondLogin = await request(app).post('/api/auth/login').send({ email, password }).expect(200);
  const loginUserResume = secondLogin.body.data.user.resume;
  const freshToken = secondLogin.body.data.token;

  const fetched = await request(app)
    .get('/api/users/me/resume')
    .set('Authorization', auth(freshToken))
    .expect(200);

  console.log('Login response resume:', JSON.stringify(loginUserResume));
  console.log('GET resume response:', JSON.stringify(fetched.body.data));

  assert.equal(loginUserResume.resumeFileName, 'persist-check.pdf');
  assert.equal(loginUserResume.education[0].school, 'Persist University');
  assert.equal(fetched.body.data.resumeUrl, uploaded.body.data.resumeUrl);
  assert.equal(fetched.body.data.education[0].degree, 'B.Sc');
  console.log('PERSISTENCE OK');

  await unlink(path.join(process.cwd(), 'uploads', path.basename(fetched.body.data.resumeUrl))).catch(() => {});
} finally {
  await User.deleteOne({ email });
  await mongoose.disconnect();
}
