import mongoose from 'mongoose';

const { Schema } = mongoose;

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
  return obj;
};

const Company = mongoose.model('Company', companySchema);
export default Company;
