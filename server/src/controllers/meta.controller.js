import { JOB_CATEGORIES, JOB_TYPES, JOB_STATUSES } from '../models/Job.js';
import { APPLICATION_STATUSES } from '../models/Application.js';
import { INTERVIEW_PLATFORMS, INTERVIEW_STATUSES } from '../models/Interview.js';
import { NOTIFICATION_TYPES } from '../models/Notification.js';
import { sendSuccess } from '../utils/response.js';

export const getMeta = async (req, res) => {
  return sendSuccess(res, {
    roles: ['seeker', 'employer', 'admin'],
    categories: JOB_CATEGORIES,
    jobTypes: JOB_TYPES,
    jobStatuses: JOB_STATUSES,
    applicationStatuses: APPLICATION_STATUSES,
    interviewPlatforms: INTERVIEW_PLATFORMS,
    interviewStatuses: INTERVIEW_STATUSES,
    notificationTypes: NOTIFICATION_TYPES,
    locations: ['Dhaka', 'Chattogram', 'Sylhet', 'Remote'],
    applicationTimeline: [
      'Application Submitted',
      'Under Review',
      'Shortlisted',
      'Interview',
    ],
  });
};
