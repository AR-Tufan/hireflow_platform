import mongoose from 'mongoose';

const { Schema } = mongoose;

export const APPLICATION_STATUSES = [
  'Pending',
  'Under Review',
  'Shortlisted',
  'Interview',
  'Rejected',
  'Hired',
];

const timelineSchema = new Schema(
  {
    stage: { type: String, trim: true, required: true },
    description: { type: String, trim: true, default: '' },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const rankingBreakdownSchema = new Schema(
  {
    key: { type: String, trim: true },
    label: { type: String, trim: true },
    score: { type: Number, min: 0, max: 100 },
    configuredWeight: { type: Number, default: 0 },
    effectiveWeight: { type: Number, default: 0 },
    contribution: { type: Number, default: 0 },
    reason: { type: String, trim: true, default: '' },
  },
  { _id: false }
);

const rankingSchema = new Schema(
  {
    overall: { type: Number, min: 0, max: 100, default: 0 },
    skillMatch: { type: Number, min: 0, max: 100, default: 0 },
    matchedCount: { type: Number, default: 0 },
    requiredCount: { type: Number, default: 0 },
    matchedSkills: [{ type: String, trim: true }],
    missingSkills: [{ type: String, trim: true }],
    preferredSkills: {
      matched: [{ type: String, trim: true }],
      missing: [{ type: String, trim: true }],
      matchedCount: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
    },
    breakdown: { type: [rankingBreakdownSchema], default: () => [] },
    explanation: { type: String, trim: true, default: '' },
    // Cached job-specific Gemini semantic evaluation. Never recomputed on a
    // ranking page refresh unless the CV or job requirements changed.
    ai: {
      status: { type: String, trim: true, default: 'none' },
      message: { type: String, trim: true, default: '' },
      model: { type: String, trim: true, default: '' },
      jobHash: { type: String, default: '' },
      cvHash: { type: String, default: '' },
      semanticRelevance: {
        available: { type: Boolean, default: false },
        score: { type: Number, min: 0, max: 100, default: 0 },
        rationale: { type: String, trim: true, default: '' },
      },
      summary: { type: String, trim: true, default: '' },
      strengths: [{ type: String, trim: true }],
      improvementAreas: [{ type: String, trim: true }],
      calculatedAt: { type: Date },
    },
    relevantExperience: {
      available: { type: Boolean, default: false },
      score: { type: Number, default: 0 },
      relevantCount: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
    },
    relevantProjects: {
      available: { type: Boolean, default: false },
      score: { type: Number, default: 0 },
      relevantCount: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
    },
    educationRelevance: {
      available: { type: Boolean, default: false },
      score: { type: Number, default: 0 },
      relevantCount: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
    },
    extraction: {
      status: { type: String, trim: true, default: 'none' },
      message: { type: String, trim: true, default: '' },
      pageCount: { type: Number, default: 0 },
    },
    jobSkillsHash: { type: String, default: '' },
    calculatedAt: { type: Date },
  },
  { _id: false }
);

const applicationSchema = new Schema(
  {
    job: { type: Schema.Types.ObjectId, ref: 'Job', required: true, index: true },
    applicant: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    company: { type: Schema.Types.ObjectId, ref: 'Company', index: true },
    employer: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    status: {
      type: String,
      enum: APPLICATION_STATUSES,
      default: 'Pending',
      index: true,
    },
    matchScore: { type: Number, min: 0, max: 100, default: 0 },
    // Transparent, persisted explanation of how matchScore was calculated.
    ranking: { type: rankingSchema, default: () => ({}) },
    matchedSkills: [{ type: String, trim: true }],
    missingSkills: [{ type: String, trim: true }],
    coverLetter: { type: String, trim: true, default: '' },
    resumeUrl: { type: String, trim: true, default: '' },
    notes: { type: String, trim: true, default: '' },
    timeline: { type: [timelineSchema], default: () => [] },
  },
  { timestamps: true }
);

applicationSchema.index({ job: 1, applicant: 1 }, { unique: true });
applicationSchema.index({ applicant: 1, createdAt: -1 });
applicationSchema.index({ employer: 1, status: 1 });

applicationSchema.pre('save', function (next) {
  if (this.isNew && this.timeline.length === 0) {
    this.timeline.push({
      stage: 'Application Submitted',
      description: 'Your application was successfully submitted.',
      at: this.createdAt || new Date(),
    });
  }
  next();
});

applicationSchema.methods.toJSON = function () {
  const obj = this.toObject();
  delete obj.__v;
  return obj;
};

const Application = mongoose.model('Application', applicationSchema);
export default Application;
