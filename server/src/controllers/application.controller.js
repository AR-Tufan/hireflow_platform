import Application from '../models/Application.js';
import Job from '../models/Job.js';
import User from '../models/User.js';
import Notification from '../models/Notification.js';
import {
  analyzeResumeForRanking,
  jobSkillsHash,
  rankApplication,
  serializeRanking,
} from '../services/candidateRanking.service.js';
import { syncResumeAnalysis } from '../services/rankingPersistence.service.js';
import { badRequest, forbidden, notFound } from '../utils/apiError.js';
import { sendSuccess } from '../utils/response.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getPagination, buildMeta } from '../utils/query.js';

const STATUS_STAGES = {
  'Under Review': {
    stage: 'Under Review',
    description: 'Employer is reviewing your profile.',
  },
  Shortlisted: {
    stage: 'Shortlisted',
    description: 'Congratulations! You have been shortlisted for an interview.',
  },
  Interview: { stage: 'Interview', description: 'Your interview has been scheduled.' },
  Rejected: { stage: 'Rejected', description: 'Your application was not selected.' },
  Hired: { stage: 'Hired', description: 'Congratulations! You have been hired.' },
};

async function createNotification(userId, type, title, message, link = '') {
  await Notification.create({ user: userId, type, title, message, link });
}

export const applyToJob = asyncHandler(async (req, res) => {
  if (req.user.role !== 'seeker') throw forbidden('Only job seekers can apply to jobs');

  const job = await Job.findById(req.params.jobId || req.body.job);
  if (!job) throw notFound('Job not found');
  if (job.status !== 'Active') throw badRequest('This job is not accepting applications');
  if (job.applicationDeadline && new Date(job.applicationDeadline) < new Date()) {
    throw badRequest('The application deadline has passed');
  }
  if (await Application.exists({ job: job._id, applicant: req.user._id })) {
    throw badRequest('You have already applied to this job');
  }

  const seeker = await User.findById(req.user._id);
  // The profile CV is authoritative; never accept an arbitrary resumeUrl from
  // the request body (it could reference another applicant's uploaded file).
  const resumeUrl = seeker.resume?.resumeUrl || '';
  const seekerResume = seeker.resume?.toObject?.() || seeker.resume || {};

  // Extract once, persist the result on the seeker profile, then rank against
  // this job's current requirements.
  const { analysis, candidateSkills, extractedNow } = await analyzeResumeForRanking({
    resume: seekerResume,
    resumeUrl,
  });
  const ranking = rankApplication({
    job: job.toObject?.() || job,
    candidateSkills,
    profile: seekerResume,
    analysis,
  });
  const score = ranking.overall;
  const matchedSkills = ranking.matchedSkills;
  const missingSkills = ranking.missingSkills;

  const application = await Application.create({
    job: job._id,
    applicant: req.user._id,
    company: job.company,
    employer: job.postedBy,
    matchScore: score,
    ranking: serializeRanking(ranking, jobSkillsHash(job), analysis),
    matchedSkills,
    missingSkills,
    coverLetter: req.body.coverLetter || '',
    resumeUrl,
    status: 'Pending',
  });

  if (extractedNow) {
    await syncResumeAnalysis(seeker._id, analysis, candidateSkills);
  }

  job.applicantsCount += 1;
  await job.save({ validateBeforeSave: false });

  const cvNote =
    analysis.status === 'ok'
      ? 'based on resume PDF + profile'
      : `based on profile skills only (${analysis.message || 'CV text unavailable'})`;
  const rankingNote = ` Match score: ${score}% (${cvNote}).`;
  await createNotification(
    job.postedBy,
    'New Applicant',
    'New Applicant',
    `${seeker.name} applied for ${job.title}.${rankingNote}`,
    `/employer-applicant-detail?id=${application._id}`
  );

  return sendSuccess(res, application, 'Application submitted successfully', 201);
});

export const getMyApplications = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = { applicant: req.user._id };
  if (req.query.status) filter.status = req.query.status;

  const [applications, total] = await Promise.all([
    Application.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('job', 'title location jobType salary skills companyName applicationDeadline')
      .populate('company', 'name logo'),
    Application.countDocuments(filter),
  ]);

  return sendSuccess(res, applications, 'Applications retrieved', 200, buildMeta(total, page, limit));
});

async function getAuthorizedApplication(req) {
  const application = await Application.findById(req.params.id)
    .populate('job', 'title companyName')
    .populate('company', 'name logo')
    .populate('applicant', 'name email phone location resume');
  if (!application) throw notFound('Application not found');

  const isApplicant = String(application.applicant?._id || application.applicant) === String(req.user._id);
  const isEmployer = String(application.employer) === String(req.user._id);
  if (!isApplicant && !isEmployer && req.user.role !== 'admin') {
    throw forbidden('Not allowed to view this application');
  }
  return application;
}

export const getApplication = asyncHandler(async (req, res) => {
  const application = await getAuthorizedApplication(req);
  return sendSuccess(res, application, 'Application details');
});

async function setApplicationStatus(req) {
  const application = await Application.findById(req.params.id).populate('job', 'title companyName');
  if (!application) throw notFound('Application not found');
  if (String(application.employer) !== String(req.user._id) && req.user.role !== 'admin') {
    throw forbidden('Not allowed to update this application');
  }

  const status = req.body.status;
  application.status = status;
  if (req.body.notes !== undefined) application.notes = req.body.notes;

  const stage = STATUS_STAGES[status];
  if (stage && !application.timeline.some((entry) => entry.stage === stage.stage)) {
    application.timeline.push({ ...stage, at: new Date() });
  }
  await application.save();

  const jobTitle = application.job?.title ? `"${application.job.title}"` : 'your application';
  const company = application.job?.companyName ? ` at ${application.job.companyName}` : '';
  const statusMessages = {
    Shortlisted: `Good news! You were shortlisted for ${jobTitle}${company}. The employer may contact you to schedule an interview.`,
    Rejected: `Your application for ${jobTitle}${company} was not selected this time.`,
    'Under Review': `Your application for ${jobTitle}${company} is now under review.`,
    Interview: `An interview was scheduled for ${jobTitle}${company}. Check the application details for time and location.`,
    Hired: `Congratulations! You were selected for ${jobTitle}${company}.`,
  };

  await createNotification(
    application.applicant,
    'Application Update',
    status === 'Shortlisted' ? 'You were shortlisted' : status === 'Rejected' ? 'Application update' : 'Application Update',
    statusMessages[status] || `Your application for ${jobTitle}${company} was updated to ${status}.`,
    `/seeker-application-detail?id=${application._id}`
  );

  return Application.findById(application._id)
    .populate('job', 'title companyName')
    .populate('company', 'name logo')
    .populate('applicant', 'name email phone location resume');
}

export const updateApplicationStatus = asyncHandler(async (req, res) => {
  const application = await setApplicationStatus(req);
  return sendSuccess(res, application, 'Application status updated');
});

export const withdrawApplication = asyncHandler(async (req, res) => {
  const application = await Application.findById(req.params.id);
  if (!application) throw notFound('Application not found');
  if (String(application.applicant) !== String(req.user._id)) {
    throw forbidden('Not allowed to withdraw this application');
  }
  if (!['Pending', 'Under Review'].includes(application.status)) {
    throw badRequest('This application can no longer be withdrawn');
  }

  await application.deleteOne();
  await Job.updateOne({ _id: application.job }, { $inc: { applicantsCount: -1 } });
  return sendSuccess(res, null, 'Application withdrawn');
});

export const shortlistApplicant = asyncHandler(async (req, res) => {
  const application = await setApplicationStatus({ ...req, body: { ...req.body, status: 'Shortlisted' } });
  return sendSuccess(res, application, 'Candidate shortlisted');
});

export const rejectApplicant = asyncHandler(async (req, res) => {
  const application = await setApplicationStatus({ ...req, body: { ...req.body, status: 'Rejected' } });
  return sendSuccess(res, application, 'Candidate rejected');
});
