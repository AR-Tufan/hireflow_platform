import mongoose from 'mongoose';
import { PAYMENT_PROVIDERS, PAYMENT_STATUSES } from '../config/subscription.js';
import { sanitizePaymentMetadata } from '../services/audit.service.js';

const { Schema } = mongoose;

const planSnapshotSchema = new Schema(
  {
    planId: { type: Schema.Types.ObjectId, ref: 'SubscriptionPlan' },
    name: { type: String, trim: true, default: '' },
    slug: { type: String, trim: true, default: '' },
    price: { type: Number, min: 0, default: 0 },
    currency: { type: String, default: 'BDT' },
    billingCycle: { type: String, default: 'monthly' },
  },
  { _id: false }
);

const paymentSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    subscription: { type: Schema.Types.ObjectId, ref: 'Subscription', required: true, index: true },
    // Server-generated unique transaction ID sent to the gateway; never from client.
    transactionId: { type: String, required: true, unique: true, trim: true },
    provider: { type: String, enum: PAYMENT_PROVIDERS, default: 'sslcommerz' },
    planSnapshot: { type: planSnapshotSchema, default: () => ({}) },
    amount: { type: Number, required: true, min: [0, 'Amount cannot be negative'] },
    currency: { type: String, default: 'BDT', uppercase: true, trim: true },
    status: { type: String, enum: PAYMENT_STATUSES, default: 'pending' },
    // Optional gateway references. Never default these to null: sparse/partial
    // unique indexes must not treat missing references as duplicate null values.
    providerTransactionId: {
      type: String,
      trim: true,
      validate: (value) => value === undefined || value.length > 0,
    },
    validationId: {
      type: String,
      trim: true,
      validate: (value) => value === undefined || value.length > 0,
    },
    verifiedAt: { type: Date, default: null },
    failureReason: { type: String, trim: true, default: '' },
    // Sanitized metadata only: never store gateway credentials or CV content.
    metadata: { type: Schema.Types.Mixed, default: () => ({}) },
  },
  { timestamps: true }
);

// Enforce sanitization on every write path (including lean/bulk inserts).
paymentSchema.pre('validate', function (next) {
  if (this.metadata !== undefined) this.metadata = sanitizePaymentMetadata(this.metadata);
  next();
});

paymentSchema.index({ user: 1, createdAt: -1 });
paymentSchema.index({ status: 1, createdAt: -1 });
paymentSchema.index(
  { providerTransactionId: 1 },
  {
    unique: true,
    partialFilterExpression: { providerTransactionId: { $type: 'string', $gt: '' } },
    name: 'uniq_payment_provider_transaction',
  }
);
paymentSchema.index(
  { validationId: 1 },
  {
    unique: true,
    partialFilterExpression: { validationId: { $type: 'string', $gt: '' } },
    name: 'uniq_payment_validation',
  }
);

paymentSchema.methods.toJSON = function () {
  const obj = this.toObject();
  delete obj.metadata;
  return obj;
};

const Payment = mongoose.model('Payment', paymentSchema);
export default Payment;
