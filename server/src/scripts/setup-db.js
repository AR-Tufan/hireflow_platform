import mongoose from 'mongoose';
import { env } from '../config/env.js';
import User from '../models/User.js';
import Company from '../models/Company.js';
import Job from '../models/Job.js';
import Application from '../models/Application.js';
import Interview from '../models/Interview.js';
import Notification from '../models/Notification.js';
import SavedJob from '../models/SavedJob.js';
import ContactMessage from '../models/ContactMessage.js';

const MODELS = [
  User,
  Company,
  Job,
  Application,
  Interview,
  Notification,
  SavedJob,
  ContactMessage,
];

async function setupDatabase() {
  if (!process.env.MONGO_URI) {
    throw new Error(
      'MONGO_URI is not set. Copy server/.env.example to server/.env and paste your MongoDB Atlas connection string there.'
    );
  }

  await mongoose.connect(env.mongoUri, { serverSelectionTimeoutMS: 10000 });

  const dbName = mongoose.connection.name;
  console.log(`[setup:db] Connected to database "${dbName}" on ${mongoose.connection.host}`);

  if (env.mongoUri.includes('127.0.0.1') || env.mongoUri.includes('localhost')) {
    console.warn('[setup:db] Warning: MONGO_URI points to local MongoDB, not Atlas.');
  }

  for (const Model of MODELS) {
    const name = Model.collection.name;
    let created = false;

    try {
      await Model.createCollection();
      created = true;
    } catch (err) {
      // 48 / NamespaceExists means the collection is already there - that is fine.
      if (err?.code !== 48 && err?.codeName !== 'NamespaceExists') throw err;
    }

    // Creates any missing indexes declared on the Mongoose schemas.
    // Does NOT drop existing indexes or delete any documents.
    await Model.createIndexes();

    const indexes = await Model.collection.indexes();
    console.log(
      `[setup:db] ${created ? 'Created' : 'Verified'} collection "${name}" (${indexes.length} index${indexes.length === 1 ? '' : 'es'})`
    );
  }

  const collections = (await mongoose.connection.db.listCollections().toArray())
    .map((collection) => collection.name)
    .sort();

  console.log(
    `[setup:db] Database "${dbName}" now has ${collections.length} collections: ${collections.join(', ')}`
  );
}

try {
  await setupDatabase();
  console.log('[setup:db] Done. No demo data was inserted. Run "npm run seed" if you want demo data.');
} catch (err) {
  console.error(`[setup:db] Failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
