import mongoose from 'mongoose';

const { Schema } = mongoose;

export const INTERVIEW_PLATFORMS = ['Google Meet', 'Zoom', 'Microsoft Teams', 'Onsite', 'Phone'];
export const INTERVIEW_STATUSES = ['Upcoming', 'Completed', 'Cancelled'];

const interviewSchema = new Schema(
  {
    application: { type: Schema.Types.ObjectId, ref: 'Application', required: true, index: true },
    job: { type: Schema.Types.ObjectId, ref: 'Job', index: true },
    applicant: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    employer: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    dateTime: { type: Date, required: [true, 'Date and time is required'] },
    platform: { type: String, enum: INTERVIEW_PLATFORMS, default: 'Google Meet' },
    meetingLink: { type: String, trim: true, default: '' },
    location: { type: String, trim: true, default: '' },
    durationMinutes: { type: Number, default: 30 },
    notes: { type: String, trim: true, default: '' },
    status: { type: String, enum: INTERVIEW_STATUSES, default: 'Upcoming', index: true },
  },
  { timestamps: true }
);

interviewSchema.index({ employer: 1, dateTime: -1 });
interviewSchema.index({ applicant: 1, dateTime: -1 });

const Interview = mongoose.model('Interview', interviewSchema);
export default Interview;
