import mongoose from 'mongoose';

const { Schema } = mongoose;

export const JOB_CATEGORIES = [
  'IT & Software',
  'Engineering',
  'Marketing',
  'Finance',
  'Design',
  'Other',
];

export const JOB_TYPES = ['Full Time', 'Part Time', 'Remote', 'Contract', 'Internship'];

export const JOB_STATUSES = ['Active', 'Closed', 'Draft', 'Flagged', 'Pending Review'];

const jobSchema = new Schema(
  {
    title: {
      type: String,
      required: [true, 'Job title is required'],
      trim: true,
      maxlength: [150, 'Job title cannot exceed 150 characters'],
    },
    slug: { type: String, lowercase: true, trim: true, index: true },
    company: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    companyName: { type: String, trim: true, default: '' },
    postedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    category: {
      type: String,
      enum: JOB_CATEGORIES,
      default: 'IT & Software',
      index: true,
    },
    jobType: { type: String, enum: JOB_TYPES, default: 'Full Time', index: true },
    location: { type: String, trim: true, default: 'Dhaka, Bangladesh', index: true },
    salary: { type: String, trim: true, default: '' },
    salaryMin: { type: Number, default: undefined },
    salaryMax: { type: Number, default: undefined },
    skills: [{ type: String, trim: true }],
    preferredSkills: [{ type: String, trim: true }],
    description: { type: String, trim: true, default: '' },
    responsibilities: [{ type: String, trim: true }],
    requirements: [{ type: String, trim: true }],
    applicationDeadline: { type: Date },
    status: { type: String, enum: JOB_STATUSES, default: 'Active', index: true },
    featured: { type: Boolean, default: false },
    views: { type: Number, default: 0 },
    applicantsCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

jobSchema.index({ title: 'text', companyName: 'text', skills: 'text', description: 'text' });

jobSchema.pre('validate', function (next) {
  if (this.title && !this.slug) {
    this.slug = `${this.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')}-${Date.now().toString(36)}`;
  }
  next();
});

jobSchema.methods.toJSON = function () {
  const obj = this.toObject();
  delete obj.__v;
  return obj;
};

const Job = mongoose.model('Job', jobSchema);
export default Job;
