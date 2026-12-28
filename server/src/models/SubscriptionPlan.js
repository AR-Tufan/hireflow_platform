import mongoose from 'mongoose';
import { BILLING_CYCLES, VALID_CURRENCIES } from '../config/subscription.js';

const { Schema } = mongoose;

const featureDetailSchema = new Schema(
  {
    key: { type: String, required: true, trim: true },
    label: { type: String, required: true, trim: true },
    description: { type: String, trim: true, default: '' },
  },
  { _id: false }
);

const limitsSchema = new Schema(
  {
    maxActiveJobs: { type: Number, min: 0, default: 0 },
    maxBulkCvFiles: { type: Number, min: 0, default: 0 },
    maxRecruiters: { type: Number, min: 0, default: 0 },
    maxAiReviewsPerMonth: { type: Number, min: 0, default: 0 },
  },
  { _id: false }
);

const subscriptionPlanSchema = new Schema(
  {
    name: { type: String, required: [true, 'Plan name is required'], trim: true },
    slug: {
      type: String,
      required: [true, 'Plan slug is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[a-z0-9-]+$/, 'Plan slug may contain only lowercase letters, numbers and hyphens'],
    },
    targetRole: {
      type: String,
      enum: ['employer', 'seeker'],
      required: true,
    },
    // Prices, limits and credit grants are DB-driven; never hardcode them in logic.
    price: {
      type: Number,
      required: true,
      min: [0, 'Price cannot be negative'],
      validate: { validator: Number.isInteger, message: 'Price must be an integer BDT amount' },
    },
    currency: { type: String, enum: VALID_CURRENCIES, default: 'BDT', uppercase: true, trim: true },
    billingCycle: { type: String, enum: BILLING_CYCLES, default: 'monthly' },
    description: { type: String, trim: true, default: '' },
    features: [{ type: String, trim: true }],
    featureDetails: { type: [featureDetailSchema], default: () => [] },
    limits: { type: limitsSchema, default: () => ({}) },
    aiCredits: {
      type: Number,
      min: [0, 'AI credits cannot be negative'],
      validate: { validator: Number.isInteger, message: 'AI credits must be an integer' },
      default: 0,
    },
    isActive: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true }
);

subscriptionPlanSchema.index({ targetRole: 1, isActive: 1, sortOrder: 1 });
subscriptionPlanSchema.index({ slug: 1, targetRole: 1 });

const SubscriptionPlan = mongoose.model('SubscriptionPlan', subscriptionPlanSchema);
export default SubscriptionPlan;
