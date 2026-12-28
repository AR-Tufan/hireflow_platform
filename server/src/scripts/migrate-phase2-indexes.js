import mongoose from 'mongoose';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';
import { ALL_MODELS } from '../utils/allModels.js';
import {
  assertNoDuplicatePhase2Keys,
  findConflictingCreditReferenceIndex,
  replaceLegacyCreditReferenceIndex,
} from '../utils/indexMigration.js';

const PROTECTED_DB_NAMES = new Set(['admin', 'local', 'config']);
export const REPLACE_LEGACY_FLAG = '--replace-legacy-credit-index';

/**
 * Idempotent, explicit Phase 2 index migration on an already-connected database.
 *
 * By default this performs a read-only duplicate preflight and creates any
 * missing non-conflicting indexes. Dropping the legacy
 * uniq_active_credit_reference_per_user_type index requires the explicit
 * --replace-legacy-credit-index flag and passes the duplicate preflight first.
 * No documents are ever deleted or modified.
 */
export async function runPhase2IndexMigration(db, { replaceLegacy = false } = {}) {
  if (PROTECTED_DB_NAMES.has(db.databaseName)) {
    throw new Error(`[migrate:indexes] Refusing to modify system database "${db.databaseName}".`);
  }

  await assertNoDuplicatePhase2Keys(db);
  const legacy = await findConflictingCreditReferenceIndex(db);
  if (legacy) {
    if (!replaceLegacy) {
      throw new Error(
        `[migrate:indexes] Legacy index "${legacy.name}" still uses the old partialFilterExpression. ` +
          'No documents or indexes were modified. After reviewing the duplicate preflight above, re-run:\n' +
          `  npm run migrate:indexes -- ${REPLACE_LEGACY_FLAG}`
      );
    }
    if (await replaceLegacyCreditReferenceIndex(db)) {
      console.log(`[migrate:indexes] Dropped legacy index "${legacy.name}" (explicitly requested).`);
    }
  }

  // Create declared indexes directly on the target db so this function stays
  // independent of the default Mongoose connection's compiled models.
  for (const Model of ALL_MODELS) {
    const specs = Model.schema.indexes().map(([key, options]) => ({ ...options, key }));
    if (specs.length) {
      await db.collection(Model.collection.name).createIndexes(specs);
    }
  }
  console.log(
    `[migrate:indexes] Indexes verified on "${db.databaseName}" (idempotent; no documents deleted).`
  );
  return { legacyReplaced: Boolean(legacy && replaceLegacy) };
}

/** Connect to MONGO_URI, run the migration, and always close the connection. */
export async function migratePhase2Indexes({ replaceLegacy = false, mongoUri = env.mongoUri } = {}) {
  if (!process.env.MONGO_URI) {
    throw new Error('MONGO_URI is not set. Copy server/.env.example to server/.env first.');
  }
  await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 10000 });
  try {
    return await runPhase2IndexMigration(mongoose.connection.db, { replaceLegacy });
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1])) {
  migratePhase2Indexes({ replaceLegacy: process.argv.includes(REPLACE_LEGACY_FLAG) })
    .then(() => console.log('[migrate:indexes] Done.'))
    .catch((err) => {
      console.error(`[migrate:indexes] Failed: ${err.message}`);
      process.exitCode = 1;
    });
}
