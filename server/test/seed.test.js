import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGO_URI = mongod.getUri();
  process.env.NODE_ENV = 'test';
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('Database seed', () => {
  it('creates the demo dataset', async () => {
    const { seed } = await import('../src/scripts/seed.js');
    await seed();

    const db = mongoose.connection.db;
    const [users, companies, jobs, applications, interviews, notifications] = await Promise.all(
      ['users', 'companies', 'jobs', 'applications', 'interviews', 'notifications'].map((name) =>
        db.collection(name).countDocuments()
      )
    );

    assert.equal(users, 6);
    assert.equal(companies, 3);
    assert.equal(jobs, 6);
    assert.equal(applications, 5);
    assert.equal(interviews, 2);
    assert.equal(notifications, 4);
  });
});
