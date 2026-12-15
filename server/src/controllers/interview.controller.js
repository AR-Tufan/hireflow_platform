import Interview from '../models/Interview.js';
import Application from '../models/Application.js';
import Job from '../models/Job.js';
import Notification from '../models/Notification.js';
import { forbidden, notFound } from '../utils/apiError.js';
import { sendSuccess } from '../utils/response.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getPagination, buildMeta } from '../utils/query.js';

const INTERVIEW_STAGE = {
  stage: 'Interview',
  description: 'Your interview has been scheduled.',
};

function canManageInterview(req, interview) {
  return (
    req.user.role === 'admin' ||
    String(interview.employer) === String(req.user._id) ||
    String(interview.applicant) === String(req.user._id)
  );
}

export const listInterviews = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = {};

  if (req.query.mine === 'true' || req.user.role === 'seeker') {
    filter.applicant = req.user._id;
  } else if (req.user.role === 'employer') {
    filter.employer = req.user._id;
  }
  if (req.query.status) filter.status = req.query.status;
  if (req.query.application) filter.application = req.query.application;

  const [interviews, total] = await Promise.all([
    Interview.find(filter)
      .sort({ dateTime: -1 })
      .skip(skip)
      .limit(limit)
      .populate('applicant', 'name email phone')
      .populate('job', 'title companyName')
      .populate('application', 'status matchScore'),
    Interview.countDocuments(filter),
  ]);

  return sendSuccess(res, interviews, 'Interviews retrieved', 200, buildMeta(total, page, limit));
});

export const getInterview = asyncHandler(async (req, res) => {
  const interview = await Interview.findById(req.params.id)
    .populate('applicant', 'name email phone')
    .populate('job', 'title companyName')
    .populate('application', 'status matchScore');
  if (!interview) throw notFound('Interview not found');
  if (!canManageInterview(req, interview)) throw forbidden('Not allowed to view this interview');
  return sendSuccess(res, interview, 'Interview details');
});

export const scheduleInterview = asyncHandler(async (req, res) => {
  if (req.user.role === 'seeker') throw forbidden('Job seekers cannot schedule interviews');

  const application = await Application.findById(req.body.application);
  if (!application) throw notFound('Application not found');
  if (
    req.user.role !== 'admin' &&
    String(application.employer) !== String(req.user._id)
  ) {
    throw forbidden('Not allowed to schedule an interview for this application');
  }

  const interview = await Interview.create({
    application: application._id,
    job: req.body.job || application.job,
    applicant: application.applicant,
    employer: application.employer || req.user._id,
    dateTime: req.body.dateTime,
    platform: req.body.platform || 'Google Meet',
    meetingLink: req.body.meetingLink || '',
    location: req.body.location || '',
    durationMinutes: req.body.durationMinutes || 30,
    notes: req.body.notes || '',
    status: req.body.status || 'Upcoming',
  });

  application.status = 'Interview';
  if (!application.timeline.some((entry) => entry.stage === INTERVIEW_STAGE.stage)) {
    application.timeline.push({ ...INTERVIEW_STAGE, at: new Date() });
  }
  await application.save();

  const job = await Job.findById(interview.job).select('title companyName');
  const jobTitle = job?.title ? `"${job.title}"` : 'a position';
  const company = job?.companyName ? ` at ${job.companyName}` : '';
  const when = new Date(interview.dateTime).toLocaleString();
  const where = interview.meetingLink
    ? ` ${interview.platform || 'Meeting'} link: ${interview.meetingLink}.`
    : interview.location
      ? ` Location: ${interview.location}.`
      : interview.platform
        ? ` Platform: ${interview.platform}.`
        : '';

  await Notification.create({
    user: application.applicant,
    type: 'Interview Invitation',
    title: 'Interview Invitation',
    message: `You have been invited for an interview for ${jobTitle}${company} on ${when}.${where}${interview.notes ? ` Notes: ${interview.notes}` : ''}`,
    link: `/seeker-application-detail?id=${application._id}`,
  });

  return sendSuccess(res, interview, 'Interview scheduled successfully', 201);
});

export const updateInterview = asyncHandler(async (req, res) => {
  const interview = await Interview.findById(req.params.id);
  if (!interview) throw notFound('Interview not found');
  if (!canManageInterview(req, interview)) throw forbidden('Not allowed to update this interview');

  const allowed = ['dateTime', 'platform', 'meetingLink', 'location', 'durationMinutes', 'notes', 'status'];
  allowed.forEach((field) => {
    if (req.body[field] !== undefined) interview[field] = req.body[field];
  });
  await interview.save();
  return sendSuccess(res, interview, 'Interview updated successfully');
});

export const deleteInterview = asyncHandler(async (req, res) => {
  const interview = await Interview.findById(req.params.id);
  if (!interview) throw notFound('Interview not found');
  if (!canManageInterview(req, interview)) throw forbidden('Not allowed to delete this interview');
  await interview.deleteOne();
  return sendSuccess(res, null, 'Interview deleted');
});
