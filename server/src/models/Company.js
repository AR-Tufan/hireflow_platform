import mongoose from 'mongoose';

const { Schema } = mongoose;

const verificationDocumentSchema = new Schema(
  {
    originalName: { type: String, required: true, trim: true },
    storedName: { type: String, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    status: {
      type: String,
      enum: ['pending', 'verified', 'rejected'],
      default: 'pending',
    },
    rejectionReason: { type: String, trim: true, default: '' },
    reviewedAt: { type: Date },
  },
  { timestamps: true }
);

verificationDocumentSchema.methods.toJSON = function () {
  const obj = this.toObject();
  delete obj.storedName;
  return obj;
};

const companySchema = new Schema(
  {
    name: {
      type: String,
      required: [true, 'Company name is required'],
      trim: true,
      unique: true,
    },
    slug: { type: String, lowercase: true, trim: true, index: true },
    owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    website: { type: String, trim: true, default: '' },
    industry: {
      type: String,
      trim: true,
      default: 'Technology & Software',
    },
    location: { type: String, trim: true, default: 'Dhaka, Bangladesh' },
    size: { type: String, trim: true, default: '' },
    foundedYear: { type: String, trim: true, default: '' },
    about: { type: String, trim: true, default: '' },
    description: { type: String, trim: true, default: '' },
    logo: { type: String, trim: true, default: '' },
    socialLinks: {
      linkedin: { type: String, trim: true, default: '' },
      facebook: { type: String, trim: true, default: '' },
      twitter: { type: String, trim: true, default: '' },
    },
    isVerified: { type: Boolean, default: false },
    verificationDocuments: { type: [verificationDocumentSchema], default: [] },
  },
  { timestamps: true }
);

companySchema.pre('validate', function (next) {
  if (this.name && !this.slug) {
    this.slug = this.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
  }
  next();
});

companySchema.methods.toJSON = function () {
  const obj = this.toObject();
  delete obj.__v;
  if (Array.isArray(obj.verificationDocuments)) {
    obj.verificationDocuments = obj.verificationDocuments.map(
      ({ storedName, _id, createdAt, ...doc }) => ({
        id: String(_id),
        uploadedAt: createdAt || null,
        ...doc,
      })
    );
  }
  return obj;
};

const Company = mongoose.model('Company', companySchema);
export default Company;
