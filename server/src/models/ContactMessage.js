import mongoose from 'mongoose';

const contactMessageSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    subject: { type: String, trim: true, default: 'General inquiry' },
    message: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: ['New', 'Read', 'Archived'],
      default: 'New',
      index: true,
    },
  },
  { timestamps: true }
);

export default mongoose.model('ContactMessage', contactMessageSchema);
