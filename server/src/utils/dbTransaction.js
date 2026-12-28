import mongoose from 'mongoose';
import { safeErrorDetail } from './logSanitize.js';

/**
 * Transaction coordinator for multi-document subscription/credit writes.
 *
 * MongoDB Atlas and replica sets/sharded clusters run every credit mutation
 * inside a snapshot transaction (User balance + CreditTransaction ledger +
 * Subscription period marker commit or roll back together).
 *
 * On a standalone MongoDB server (development / mongodb-memory-server),
 * transactions are unavailable. We never silently perform unsafe multi-write
 * updates: credit.service.js uses an explicit ledger-first intent with
 * compensation and reconcileCreditState() for recovery instead.
 */

let transactionsAvailable = null;

export class TransactionsUnavailableError extends Error {
  constructor() {
    super(
      'MongoDB transactions are unavailable on this deployment. A replica set or sharded cluster (e.g. MongoDB Atlas) is required for atomic multi-document writes.'
    );
    this.name = 'TransactionsUnavailableError';
    this.code = 'TRANSACTIONS_UNAVAILABLE';
  }
}

export function isTransactionUnsupportedError(err) {
  if (!err) return false;
  if (err instanceof TransactionsUnavailableError) return true;
  if (err.code === 20 && /transaction numbers are only allowed/i.test(err.message || '')) return true;
  return /transaction numbers are only allowed on a replica set member or mongos/i.test(err.message || '');
}

/** Test hook so the explicit compensation path can be exercised deterministically. */
export function __setTransactionsAvailableForTests(value) {
  transactionsAvailable = value === null ? null : Boolean(value);
}

export async function supportsTransactions() {
  if (transactionsAvailable !== null) return transactionsAvailable;
  const description = mongoose.connection.client?.topology?.description;
  const topologyType = description?.type;
  if (topologyType === 'Single') {
    transactionsAvailable = false;
    return false;
  }
  if (topologyType === 'ReplicaSetWithPrimary' || topologyType === 'Sharded') {
    transactionsAvailable = true;
    return true;
  }
  return true;
}

export async function withDbTransaction(callback) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(
      async () => {
        result = await callback(session);
      },
      { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }
    );
    transactionsAvailable = true;
    return result;
  } catch (err) {
    if (isTransactionUnsupportedError(err)) {
      transactionsAvailable = false;
      throw new TransactionsUnavailableError();
    }
    throw err;
  } finally {
    await session.endSession();
  }
}

/**
 * Run a lifecycle write atomically on replica sets/Atlas. On standalone, run
 * the explicit compensation path so a failed secondary step never leaves a
 * half-applied subscription/credit state.
 */
export async function runWithTransactionOrCompensation({ callback, compensate }) {
  if (await supportsTransactions()) {
    try {
      return await withDbTransaction(callback);
    } catch (err) {
      if (!(err instanceof TransactionsUnavailableError)) throw err;
    }
  }
  warnCompensationMode();
  let result;
  try {
    result = await callback(null);
  } catch (err) {
    if (typeof compensate === 'function') {
      await compensate(err).catch((compErr) => {
        console.error('[db] Compensation failed:', safeErrorDetail(compErr));
      });
    }
    throw err;
  }
  return result;
}

let compensationWarningLogged = false;
export function warnCompensationMode() {
  if (compensationWarningLogged) return;
  compensationWarningLogged = true;
  console.warn(
    '[credits] Standalone MongoDB detected: using ledger-first intents with explicit compensation/reconciliation. Use MongoDB Atlas or a replica set for fully atomic transactions.'
  );
}
