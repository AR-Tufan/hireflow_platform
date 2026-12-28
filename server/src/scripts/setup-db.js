import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { ALL_MODELS } from '../utils/allModels.js';
import {
  assertNoDuplicatePhase2Keys,
  findConflictingCreditReferenceIndex,
} from '../utils/indexMigration.js';

async function setupDatabase() {
  if (!process.env.MONGO_URI) {
    throw new Error(
      'MONGO_URI is not set. Copy server/.env.example to server/.env and paste your MongoDB Atlas connection string there.'
    );
  }

  await mongoose.connect(env.mongoUri, { serverSelectionTimeoutMS: 10000 });

  const dbName = mongoose.connection.name;
  const db = mongoose.connection.db;
  console.log(`[setup:db] Connected to database "${dbName}" on ${mongoose.connection.host}`);

  if (env.mongoUri.includes('127.0.0.1') || env.mongoUri.includes('localhost')) {
    console.warn('[setup:db] Warning: MONGO_URI points to local MongoDB, not Atlas.');
  }

  // Fail fast with actionable duplicate diagnostics before building unique indexes.
  await assertNoDuplicatePhase2Keys(db);

  // Never silently drop an index; require the explicit migration command.
  const legacy = await findConflictingCreditReferenceIndex(db);
  if (legacy) {
    throw new Error(
      `[setup:db] Legacy index "${legacy.name}" conflicts with the hardened partial filter. ` +
        'No documents or indexes were modified. Run the explicit migration first:\n' +
        '  npm run migrate:indexes -- --replace-legacy-credit-index\n' +
        'Then re-run "npm run setup:db".'
    );
  }

  for (const Model of ALL_MODELS) {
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
    try {
      await Model.createIndexes();
    } catch (err) {
      if (err?.code === 85 || err?.code === 86) {
        throw new Error(
          `[setup:db] Existing index on "${name}" conflicts with the current schema (${err.message}). ` +
            'No indexes were dropped. Run "npm run migrate:indexes" to review and migrate safely.'
        );
      }
      throw err;
    }

    const indexes = await Model.collection.indexes();
    console.log(
      `[setup:db] ${created ? 'Created' : 'Verified'} collection "${name}" (${indexes.length} index${indexes.length === 1 ? '' : 'es'})`
    );
  }

  const collections = (await db.listCollections().toArray())
    .map((collection) => collection.name)
    .sort();

  console.log(
    `[setup:db] Database "${dbName}" now has ${collections.length} collections: ${collections.join(', ')}`
  );
}

try {
  await setupDatabase();
  console.log(
    '[setup:db] Done. No demo data was inserted. Run "npm run seed:plans" for a non-destructive default-plan seed; "npm run seed" clears all collections and requires explicit confirmation (ALLOW_DESTRUCTIVE_SEED / CONFIRM_DESTRUCTIVE_DB for non-local databases).'
  );
} catch (err) {
  console.error(`[setup:db] Failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
