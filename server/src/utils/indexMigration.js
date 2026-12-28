import CreditTransaction from '../models/CreditTransaction.js';
import Payment from '../models/Payment.js';
import Subscription from '../models/Subscription.js';
import SubscriptionPlan from '../models/SubscriptionPlan.js';

export const LEGACY_CREDIT_INDEX_NAME = 'uniq_active_credit_reference_per_user_type';
const NON_EMPTY_STRING = { $type: 'string', $gt: '' };

async function findDuplicateGroups(collection, match, fields) {
  const groupId = {};
  for (const field of fields) groupId[field] = `$${field}`;
  return collection
    .aggregate([
      { $match: match },
      { $group: { _id: groupId, count: { $sum: 1 }, sampleIds: { $push: '$_id' } } },
      { $match: { count: { $gt: 1 } } },
      { $limit: 5 },
      { $project: { duplicateKey: '$_id', count: 1, sampleIds: { $slice: ['$sampleIds', 3] } } },
    ])
    .toArray();
}

const UNIQUE_KEY_CHECKS = [
  {
    label: 'active credit reference (user, referenceId, type)',
    collection: () => CreditTransaction.collection.name,
    match: { state: { $in: ['pending', 'applied'] }, referenceId: NON_EMPTY_STRING },
    fields: ['user', 'referenceId', 'type'],
  },
  {
    label: 'active credit refund (user, type, refundOf)',
    collection: () => CreditTransaction.collection.name,
    match: { state: { $in: ['pending', 'applied'] }, refundOf: NON_EMPTY_STRING },
    fields: ['user', 'type', 'refundOf'],
  },
  {
    label: 'payment providerTransactionId',
    collection: () => Payment.collection.name,
    match: { providerTransactionId: NON_EMPTY_STRING },
    fields: ['providerTransactionId'],
  },
  {
    label: 'payment validationId',
    collection: () => Payment.collection.name,
    match: { validationId: NON_EMPTY_STRING },
    fields: ['validationId'],
  },
  {
    label: 'subscription plan slug',
    collection: () => SubscriptionPlan.collection.name,
    match: {},
    fields: ['slug'],
  },
  {
    label: 'one open subscription per user',
    collection: () => Subscription.collection.name,
    match: { status: { $in: ['active', 'pending'] } },
    fields: ['user'],
  },
];

/** Read-only preflight matching every unique/partial index declared on Phase 2 models. */
export async function findDuplicatePhase2Keys(db) {
  const findings = [];
  for (const check of UNIQUE_KEY_CHECKS) {
    const collectionName = check.collection();
    const dupes = await findDuplicateGroups(db.collection(collectionName), check.match, check.fields);
    for (const dupe of dupes) {
      findings.push({
        collection: collectionName,
        label: check.label,
        count: dupe.count,
        duplicateKey: dupe.duplicateKey,
        sampleIds: dupe.sampleIds,
      });
    }
  }
  return findings;
}

export async function assertNoDuplicatePhase2Keys(db) {
  const findings = await findDuplicatePhase2Keys(db);
  if (!findings.length) return;
  const details = findings
    .map(
      (f) =>
        `  - ${f.collection}: ${f.label} duplicated ${f.count} times (key=${JSON.stringify(f.duplicateKey)}, sample=${f.sampleIds.map(String).join(', ')})`
    )
    .join('\n');
  throw new Error(
    `[index-migration] Refusing to create unique indexes because duplicate keys exist:\n${details}\n` +
      'Resolve those documents manually before running setup or migration. No documents or indexes were modified.'
  );
}

/**
 * Existing databases may have the earlier uniq_active_credit_reference_per_user_type
 * index whose partialFilterExpression lacks referenceId. MongoDB rejects same-name
 * indexes with different options (IndexOptionsConflict, code 85), so setup-db
 * must surface this explicitly instead of failing cryptically or dropping it.
 */
export async function findConflictingCreditReferenceIndex(db) {
  let indexes;
  try {
    indexes = await db.collection(CreditTransaction.collection.name).indexes();
  } catch (err) {
    // Collection not created yet; there is no legacy index to conflict with.
    if (err?.code === 26 || err?.codeName === 'NamespaceNotFound') return null;
    throw err;
  }
  return (
    indexes.find((index) => {
      const sameName = index.name === LEGACY_CREDIT_INDEX_NAME;
      const sameKey = index.key?.user === 1 && index.key?.referenceId === 1 && index.key?.type === 1;
      if (!sameName && !sameKey) return false;
      return !index.partialFilterExpression?.referenceId;
    }) || null
  );
}

/** Explicit, idempotent replacement; only invoked by the opt-in migration script. */
export async function replaceLegacyCreditReferenceIndex(db) {
  const legacy = await findConflictingCreditReferenceIndex(db);
  if (!legacy) return false;
  await assertNoDuplicatePhase2Keys(db);
  await db.collection(CreditTransaction.collection.name).dropIndex(legacy.name);
  return true;
}
