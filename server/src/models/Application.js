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
