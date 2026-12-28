import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const { Schema } = mongoose;

const experienceSchema = new Schema(
  {
    company: { type: String, trim: true },
    role: { type: String, trim: true },
    startDate: { type: String, trim: true },
    endDate: { type: String, trim: true },
    description: { type: String, trim: true },
  },
  { _id: true }
);

const educationSchema = new Schema(
  {
    school: { type: String, trim: true },
    degree: { type: String, trim: true },
    field: { type: String, trim: true },
    startYear: { type: String, trim: true },
    endYear: { type: String, trim: true },
  },
  { _id: true }
);

const itemSchema = new Schema(
  {
    name: { type: String, trim: true },
    issuer: { type: String, trim: true },
    year: { type: String, trim: true },
    description: { type: String, trim: true },
    link: { type: String, trim: true },
    skills: [{ type: String, trim: true }],
  },
  { _id: true }
);

const resumeAnalysisSchema = new Schema(
  {
    version: { type: Number, default: 0 },
    status: { type: String, default: 'none' },
    message: { type: String, trim: true, default: '' },
    skills: [{ type: String, trim: true }],
    canonicalKeys: [{ type: String, trim: true }],
    headings: [{ type: String, trim: true }],
    pageCount: { type: Number, default: 0 },
    charCount: { type: Number, default: 0 },
    textHash: { type: String, default: '' },
    extractedAt: { type: Date },
  },
  { _id: false }
);

// Gemini-extracted CV profile. Cached per CV text hash so a CV is analysed once
// and the same profile is reused across every job the candidate applies to.
const aiAnalysisSchema = new Schema(
  {
    version: { type: Number, default: 0 },
    model: { type: String, trim: true, default: '' },
    status: { type: String, default: 'none' },
    message: { type: String, trim: true, default: '' },
    textHash: { type: String, default: '' },
    skills: [{ type: String, trim: true }],
    programmingLanguages: [{ type: String, trim: true }],
    frameworks: [{ type: String, trim: true }],
    databases: [{ type: String, trim: true }],
    tools: [{ type: String, trim: true }],
    yearsOfExperience: { type: Number, default: null, min: 0, max: 60 },
    experience: { type: [experienceSchema], default: () => [] },
    education: { type: [educationSchema], default: () => [] },
    projects: { type: [itemSchema], default: () => [] },
    certifications: { type: [itemSchema], default: () => [] },
    achievements: [{ type: String, trim: true }],
    summary: { type: String, trim: true, default: '' },
    analyzedAt: { type: Date },
  },
  { _id: false }
);

// Atomic credit state. All balance mutations use single-document conditional
// updates so concurrent allocation/debit requests cannot double-apply or drive
// the balance below zero. Kept out of API JSON responses.
const creditStateSchema = new Schema(
  {
    allocatedPeriods: [{ type: String }],
    appliedReferences: [{ type: String }],
  },
  { _id: false }
);

const resumeSchema = new Schema(
  {
    headline: { type: String, trim: true },
    summary: { type: String, trim: true },
    skills: [{ type: String, trim: true }],
    experience: [experienceSchema],
    education: [educationSchema],
    certifications: [itemSchema],
    projects: [itemSchema],
    resumeUrl: { type: String, trim: true },
    resumeFileName: { type: String, trim: true },
    resumeUploadedAt: { type: Date },
    // Persisted PDF extraction so rankings never re-parse an unchanged CV.
    analysis: { type: resumeAnalysisSchema, default: () => ({}) },
    // Persisted Gemini CV analysis, cached by CV text hash.
    aiAnalysis: { type: aiAnalysisSchema, default: () => ({}) },
  },
  { _id: false }
);

const userSchema = new Schema(
  {
    name: { type: String, required: [true, 'Name is required'], trim: true },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please provide a valid email address'],
    },
    password: {
      type: String,
      required: [true, 'Password is required'],
      minlength: [6, 'Password must be at least 6 characters'],
      select: false,
    },
    role: {
      type: String,
      enum: ['seeker', 'employer', 'admin'],
      default: 'seeker',
      required: true,
    },
    phone: { type: String, trim: true, default: '' },
    location: { type: String, trim: true, default: '' },
    avatar: { type: String, trim: true, default: '' },
    isActive: { type: Boolean, default: true },
    verificationStatus: {
      type: String,
      enum: ['pending', 'verified', 'rejected'],
      default: function () {
        return this.role === 'employer' ? 'pending' : 'verified';
      },
    },
    verificationRejectionReason: { type: String, trim: true, default: '' },
    company: { type: Schema.Types.ObjectId, ref: 'Company', default: null },
    companyName: { type: String, trim: true, default: '' },
    // Premium AI credit balance (allocated and deducted atomically).
    aiCredits: { type: Number, default: 0, min: 0 },
    creditState: { type: creditStateSchema, default: () => ({}) },
    resume: { type: resumeSchema, default: () => ({}) },
    savedJobs: [{ type: Schema.Types.ObjectId, ref: 'Job' }],
    passwordResetToken: { type: String, select: false },
    passwordResetExpires: { type: Date, select: false },
    lastLoginAt: { type: Date },
  },
  { timestamps: true }
);

userSchema.index({ role: 1, isActive: 1 });

userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 12);
  next();
});

userSchema.methods.comparePassword = function (candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password);
};

userSchema.methods.toJSON = function () {
  const obj = this.toObject();
  delete obj.password;
  delete obj.passwordResetToken;
  delete obj.passwordResetExpires;
  delete obj.creditState;
  return obj;
};

const User = mongoose.model('User', userSchema);
export default User;
