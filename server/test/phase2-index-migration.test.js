import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { ALL_MODELS } from '../src/utils/allModels.js';
import {
  assertNoDuplicatePhase2Keys,
  findConflictingCreditReferenceIndex,
  findDuplicatePhase2Keys,
  LEGACY_CREDIT_INDEX_NAME,
  replaceLegacyCreditReferenceIndex,
} from '../src/utils/indexMigration.js';
import { runPhase2IndexMigration, REPLACE_LEGACY_FLAG } from '../src/scripts/migrate-phase2-indexes.js';

let mongod;
let scratchConnection;
let db;
let credits;
let payments;
let plans;
let subscriptions;

const now = new Date();
const rawCredit = (userId, referenceId, refundOf) => ({
  user: userId,
  type: referenceId.startsWith('refund:') ? 'refund' : 'debit',
  amount: 1,
  balanceAfter: 0,
  state: 'applied',
  referenceId,
  ...(refundOf ? { refundOf } : {}),
  createdAt: now,
  updatedAt: now,
});

const HARDENED_CREDIT_INDEX = {
  key: { user: 1, referenceId: 1, type: 1 },
  unique: true,
  partialFilterExpression: {
    state: { $in: ['pending', 'applied'] },
    referenceId: { $type: 'string', $gt: '' },
  },
  name: LEGACY_CREDIT_INDEX_NAME,
};

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGO_URI = mongod.getUri('phase2_scratch');
  scratchConnection = await mongoose.createConnection(process.env.MONGO_URI).asPromise();
  db = scratchConnection.db;
  credits = db.collection('credittransactions');
  payments = db.collection('payments');
  plans = db.collection('subscriptionplans');
  subscriptions = db.collection('subscriptions');
});

after(async () => {
  if (scratchConnection) await scratchConnection.close();
  if (mongod) await mongod.stop();
});

describe('Index migration preflight and idempotency', () => {
  it('detects all Phase 2 duplicate keys, honours empty-string exclusions, and replaces the legacy index only explicitly', async () => {
    const userId = new mongoose.Types.ObjectId();
    const planId = new mongoose.Types.ObjectId();

    assert.deepEqual(await findDuplicatePhase2Keys(db), []);
    assert.equal(await findConflictingCreditReferenceIndex(db), null);

    // Empty strings are excluded by the hardened partial filter and are not duplicates.
    await credits.insertMany([rawCredit(userId, '', ''), rawCredit(userId, '', '')]);
    assert.deepEqual(await findDuplicatePhase2Keys(db), []);

    const dupRefs = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
    await credits.insertMany(dupRefs.map((id) => ({ ...rawCredit(userId, 'dup-active-ref', ''), _id: id })));
    await assert.rejects(() => assertNoDuplicatePhase2Keys(db), /active credit reference/);
    await credits.deleteMany({ _id: { $in: dupRefs } });

    const refundIds = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
    await credits.insertMany(refundIds.map((id) => ({
      ...rawCredit(userId, `refund:unique-${id}`, 'shared-debit-ref'),
      _id: id,
    })));
    await assert.rejects(() => assertNoDuplicatePhase2Keys(db), /active credit refund/);
    await credits.deleteMany({ _id: { $in: refundIds } });

    const subId = new mongoose.Types.ObjectId();
    const paymentIds = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
    await payments.insertMany(paymentIds.map((id) => ({
      _id: id,
      user: userId,
      subscription: subId,
      transactionId: `TXN-dupcheck-${id}`,
      amount: 100,
      currency: 'BDT',
      status: 'pending',
      providerTransactionId: 'shared-provider-id',
      validationId: 'shared-validation-id',
      createdAt: now,
      updatedAt: now,
    })));
    const paymentErrors = await assertNoDuplicatePhase2Keys(db).catch((err) => err);
    assert.ok(paymentErrors instanceof Error);
    assert.match(paymentErrors.message, /payment providerTransactionId/);
    assert.match(paymentErrors.message, /payment validationId/);
    await payments.deleteMany({ _id: { $in: paymentIds } });

    const planDup = await plans.insertOne({
      name: 'Duplicate Plan',
      slug: 'duplicate-slug',
      targetRole: 'employer',
      price: 999,
      currency: 'BDT',
      billingCycle: 'monthly',
      isActive: true,
      aiCredits: 0,
      createdAt: now,
      updatedAt: now,
    });
    await plans.insertOne({
      name: 'Second Duplicate Plan',
      slug: 'duplicate-slug',
      targetRole: 'employer',
      price: 999,
      currency: 'BDT',
      billingCycle: 'monthly',
      isActive: true,
      aiCredits: 0,
      createdAt: now,
      updatedAt: now,
    });
    await assert.rejects(() => assertNoDuplicatePhase2Keys(db), /subscription plan slug/);
    await plans.deleteMany({ slug: 'duplicate-slug' });
    await plans.insertOne({
      _id: planId,
      name: 'Clean Plan',
      slug: 'clean-slug',
      targetRole: 'employer',
      price: 999,
      currency: 'BDT',
      billingCycle: 'monthly',
      isActive: true,
      aiCredits: 0,
      createdAt: now,
      updatedAt: now,
    });
    assert.ok(planDup.acknowledged);

    const openSubs = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
    await subscriptions.insertMany(openSubs.map((id) => ({
      _id: id,
      user: userId,
      plan: planId,
      userRole: 'employer',
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    })));
    await assert.rejects(() => assertNoDuplicatePhase2Keys(db), /one open subscription per user/);
    await subscriptions.deleteMany({ _id: { $in: openSubs } });
    assert.deepEqual(await findDuplicatePhase2Keys(db), []);
  });

  it('detects the legacy partial filter conflict and refuses replacement while duplicates remain', async () => {
    const userId = new mongoose.Types.ObjectId();
    await credits.deleteMany({});

    // Simulate an existing legacy-named index before duplicates are present.
    await credits.createIndex(
      { user: 1, referenceId: 1, type: 1 },
      {
        partialFilterExpression: { state: { $in: ['pending', 'applied'] } },
        name: LEGACY_CREDIT_INDEX_NAME,
      }
    );
    const legacyDupIds = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
    await credits.insertMany(legacyDupIds.map((id) => ({
      ...rawCredit(userId, 'dup-before-legacy-replace', ''),
      _id: id,
    })));
    // The duplicate preflight must refuse to drop the legacy index.
    await assert.rejects(() => replaceLegacyCreditReferenceIndex(db), /duplicate keys/);
    assert.ok(await findConflictingCreditReferenceIndex(db));
    await credits.deleteMany({ _id: { $in: legacyDupIds } });

    // Recreate as the actual legacy unique index to verify the options conflict.
    await credits.dropIndex(LEGACY_CREDIT_INDEX_NAME);
    await credits.createIndex(
      { user: 1, referenceId: 1, type: 1 },
      {
        unique: true,
        partialFilterExpression: { state: { $in: ['pending', 'applied'] } },
        name: LEGACY_CREDIT_INDEX_NAME,
      }
    );
    const legacy = await findConflictingCreditReferenceIndex(db);
    assert.equal(legacy.name, LEGACY_CREDIT_INDEX_NAME);
    await assert.rejects(
      () => credits.createIndex(HARDENED_CREDIT_INDEX.key, HARDENED_CREDIT_INDEX),
      (err) => err.code === 85 || err.code === 86
    );

    assert.equal(await replaceLegacyCreditReferenceIndex(db), true);
    await credits.createIndex(HARDENED_CREDIT_INDEX.key, HARDENED_CREDIT_INDEX);
    assert.equal(await findConflictingCreditReferenceIndex(db), null);
    const hardened = (await credits.indexes()).find((i) => i.name === LEGACY_CREDIT_INDEX_NAME);
    assert.deepEqual(hardened.partialFilterExpression.referenceId, { $type: 'string', $gt: '' });

    // Idempotent repeat runs.
    assert.equal(await replaceLegacyCreditReferenceIndex(db), false);
    await credits.createIndex(HARDENED_CREDIT_INDEX.key, HARDENED_CREDIT_INDEX);
    assert.deepEqual(await findDuplicatePhase2Keys(db), []);
  });

  it('runPhase2IndexMigration refuses the legacy index without the explicit flag and succeeds with it', async () => {
    // A separate scratch database keeps this isolated from the preflight test.
    const scriptDb = mongoose.createConnection(mongod.getUri('phase2_migrate_script'));
    await scriptDb.asPromise();
    try {
      assert.equal(REPLACE_LEGACY_FLAG, '--replace-legacy-credit-index');
      await scriptDb.db.collection('credittransactions').createIndex(
        { user: 1, referenceId: 1, type: 1 },
        {
          unique: true,
          partialFilterExpression: { state: { $in: ['pending', 'applied'] } },
          name: LEGACY_CREDIT_INDEX_NAME,
        }
      );

      await assert.rejects(
        () => runPhase2IndexMigration(scriptDb.db),
        /--replace-legacy-credit-index/
      );
      assert.ok(await findConflictingCreditReferenceIndex(scriptDb.db));

      const result = await runPhase2IndexMigration(scriptDb.db, { replaceLegacy: true });
      assert.equal(result.legacyReplaced, true);
      assert.equal(await findConflictingCreditReferenceIndex(scriptDb.db), null);
      for (const Model of ALL_MODELS) {
        const names = (await scriptDb.db.collection(Model.collection.name).indexes()).map((i) => i.name);
        assert.ok(names.length >= 1, `${Model.collection.name} should have indexes`);
      }
      const hardened = (await scriptDb.db.collection('credittransactions').indexes())
        .find((i) => i.name === LEGACY_CREDIT_INDEX_NAME);
      assert.deepEqual(hardened.partialFilterExpression.referenceId, { $type: 'string', $gt: '' });

      // Idempotent repeat run with the flag.
      assert.deepEqual(
        await runPhase2IndexMigration(scriptDb.db, { replaceLegacy: true }),
        { legacyReplaced: false }
      );
      assert.equal(await scriptDb.db.collection('credittransactions').countDocuments(), 0);
    } finally {
      await scriptDb.db.dropDatabase();
      await scriptDb.close();
    }
  });
});
