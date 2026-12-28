import mongoose from 'mongoose';
import { BILLING_CYCLES, PAYMENT_PROVIDERS, SUBSCRIPTION_STATUSES } from '../config/subscription.js';

const { Schema } = mongoose;

const subscriptionPlanSnapshotSchema = new Schema(
  {
    planId: { type: Schema.Types.ObjectId, ref: 'SubscriptionPlan', default: null },
    name: { type: String, trim: true, default: '' },
    slug: { type: String, trim: true, default: '' },
    targetRole: { type: String, enum: ['employer', 'seeker'] },
    price: { type: Number, min: 0, default: 0 },
    currency: { type: String, default: 'BDT' },
    billingCycle: { type: String, enum: BILLING_CYCLES, default: 'monthly' },
    features: [String],
    aiCredits: { type: Number, min: 0, default: 0 },
  },
  { _id: false }
);

const subscriptionSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    plan: { type: Schema.Types.ObjectId, ref: 'SubscriptionPlan', required: true },
    userRole: { type: String, enum: ['employer', 'seeker'], required: true },
    status: { type: String, enum: SUBSCRIPTION_STATUSES, default: 'pending' },
    billingCycle: { type: String, enum: BILLING_CYCLES, default: 'monthly' },
    // Checkout-time plan values so later admin edits never strand an in-flight payment.
    planSnapshot: { type: subscriptionPlanSnapshotSchema, default: () => ({}) },
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null },
    // Manual renewal only; no automatic/recurring charges.
    autoRenew: { type: Boolean, default: false },
    paymentProvider: { type: String, enum: PAYMENT_PROVIDERS, default: 'sslcommerz' },
    lastPayment: { type: Schema.Types.ObjectId, ref: 'Payment', default: null },
    activatedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    cancellationReason: { type: String, trim: true, default: '' },
    suspendedAt: { type: Date, default: null },
    suspensionReason: { type: String, trim: true, default: '' },
    // Total credits allocated across all periods of this subscription.
    creditsAllocated: { type: Number, min: 0, default: 0 },
    // Subscription-scoped period marker (<subscriptionId>:P<n>) used as an atomic guard.
    creditPeriodKey: { type: String, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

subscriptionSchema.index({ user: 1, status: 1 });
subscriptionSchema.index({ status: 1, endDate: 1 });
// Database-level guarantee: a user can have at most one open (pending/active)
// subscription, even when activation requests arrive concurrently.
subscriptionSchema.index(
  { user: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['active', 'pending'] } },
    name: 'uniq_one_open_subscription_per_user',
  }
);

const Subscription = mongoose.model('Subscription', subscriptionSchema);
export default Subscription;
