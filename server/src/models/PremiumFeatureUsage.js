import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Dedicated, append-only record of real Premium feature usage.
 * CreditTransaction is intentionally NOT used as a usage source because it also
 * contains credit allocations, expiries, refunds and purchases. This collection
 * only receives events from actual premium feature entry points, and eventKey
 * makes retries / repeated middleware execution idempotent.
 *
 * Never store CV contents, private documents, tokens, API keys or raw request
 * payloads here. `metadata` is sanitized to a small primitive allowlist.
 */
const premiumFeatureUsageSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    userRole: { type: String, enum: ['employer', 'seeker'], required: true },
    featureKey: { type: String, required: true, trim: true },
    // Deterministic idempotency key scoped to the user + feature + operation.
    eventKey: { type: String, required: true, unique: true, trim: true },
    metadata: { type: Schema.Types.Mixed, default: () => ({}) },
  },
  { timestamps: true }
);

premiumFeatureUsageSchema.index({ createdAt: -1 });
premiumFeatureUsageSchema.index({ featureKey: 1, createdAt: -1 });
premiumFeatureUsageSchema.index({ user: 1, createdAt: -1 });
premiumFeatureUsageSchema.index({ userRole: 1, createdAt: -1 });
premiumFeatureUsageSchema.index({ user: 1, featureKey: 1, createdAt: -1 });

const PremiumFeatureUsage = mongoose.model('PremiumFeatureUsage', premiumFeatureUsageSchema);
export default PremiumFeatureUsage;
