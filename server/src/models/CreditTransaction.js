import mongoose from 'mongoose';
import { CREDIT_TRANSACTION_TYPES } from '../config/subscription.js';

const { Schema } = mongoose;

const creditTransactionSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: CREDIT_TRANSACTION_TYPES, required: true },
    // Always a positive magnitude; type determines direction.
    amount: { type: Number, required: true, min: [1, 'Amount must be positive'] },
    balanceAfter: { type: Number, required: true, min: [0, 'Balance cannot be negative'] },
    // 'pending' = intent written before balance application; 'applied' = committed;
    // 'void' = compensated failure, does not block a retry with the same reference.
    state: { type: String, enum: ['pending', 'applied', 'void'], default: 'pending', index: true },
    // Bounded lease used by reconcileCreditState() so concurrent workers cannot
    // apply the same pending intent twice. Unset once finalized or released.
    reconcileLock: { type: Date, default: null },
    voidReason: { type: String, trim: true, default: '' },
    feature: { type: String, trim: true, default: '' },
    description: { type: String, trim: true, default: '' },
    subscription: { type: Schema.Types.ObjectId, ref: 'Subscription', default: null },
    periodKey: { type: String, default: '' },
    // Mandatory idempotency key shared by the balance update and this ledger entry.
    referenceId: {
      type: String,
      required: true,
      trim: true,
      validate: { validator: (value) => typeof value === 'string' && value.length > 0, message: 'referenceId cannot be empty' },
    },
    // Debit referenceId that a refund belongs to; at most one refund per debit.
    // Left unset for non-refunds so the partial unique index only covers refunds.
    refundOf: {
      type: String,
      trim: true,
      validate: { validator: (value) => value === undefined || value.length > 0, message: 'refundOf cannot be empty' },
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

creditTransactionSchema.index({ user: 1, createdAt: -1 });
creditTransactionSchema.index(
  { user: 1, referenceId: 1, type: 1 },
  {
    unique: true,
    partialFilterExpression: {
      state: { $in: ['pending', 'applied'] },
      referenceId: { $type: 'string', $gt: '' },
    },
    name: 'uniq_active_credit_reference_per_user_type',
  }
);
creditTransactionSchema.index(
  { user: 1, type: 1, refundOf: 1 },
  {
    unique: true,
    partialFilterExpression: {
      state: { $in: ['pending', 'applied'] },
      refundOf: { $type: 'string', $gt: '' },
    },
    name: 'uniq_refund_per_debit',
  }
);
creditTransactionSchema.index({ state: 1, updatedAt: 1 });

const CreditTransaction = mongoose.model('CreditTransaction', creditTransactionSchema);
export default CreditTransaction;
