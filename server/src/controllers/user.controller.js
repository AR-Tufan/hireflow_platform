import { unlink } from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';
import User from '../models/User.js';
import Job from '../models/Job.js';
import Application from '../models/Application.js';
import Interview from '../models/Interview.js';
import { publicUser } from '../middleware/auth.js';
import { badRequest, conflict, forbidden, notFound } from '../utils/apiError.js';
import { sendSuccess } from '../utils/response.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { uploadDir } from '../config/upload.js';
import { resolveApplicantCvFile } from '../services/pdfText.service.js';
import { analyzeCvProfile } from '../services/aiCvAnalysis.service.js';
import {
  refreshApplicantRankings,
  syncResumeAnalysis,
} from '../services/rankingPersistence.service.js';
import { debitCredits } from '../services/credit.service.js';
import { shouldDeductAiCredits } from '../services/accessControl.service.js';
import {
  operationUsageEventKey,
  recordPremiumFeatureUsage,
} from '../services/premiumFeatureUsage.service.js';

const PROFILE_FIELDS = [
  'name',
  'phone',
  'location',
  'avatar',
  'companyName',
  'resume.headline',
  'resume.summary',
  'resume.skills',
  'resume.experience',
  'resume.education',
  'resume.certifications',
  'resume.projects',
  'resume.resumeUrl',
];

const pick = (source, fields) => {
  const output = {};
  for (const field of fields) {
    const value = field.split('.').reduce((acc, part) => acc?.[part], source);
    if (value !== undefined) output[field] = value;
  }
  return output;
};

export const updateMe = asyncHandler(async (req, res) => {
  const updates = pick(req.body, PROFILE_FIELDS);
  if (req.body.email && req.body.email !== req.user.email) {
    const email = String(req.body.email).trim().toLowerCase();
    if (await User.findOne({ email, _id: { $ne: req.user._id } })) {
      throw conflict('This email is already in use');
    }
    updates.email = email;
  }

  const user = await User.findByIdAndUpdate(
    req.user._id,
    { $set: updates },
    { new: true, runValidators: true }
  ).populate('company', '-verificationDocuments');

  return sendSuccess(res, publicUser(user), 'Profile updated successfully');
});

export const changePassword = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('+password');
  const currentPassword = req.body.currentPassword || req.body.oldPassword;
  if (!(await user.comparePassword(currentPassword || ''))) {
    throw badRequest('Current password is incorrect');
  }
  if (req.body.newPassword !== req.body.confirmPassword) {
    throw badRequest('New password and confirm password do not match');
  }
  user.password = req.body.newPassword;
  await user.save();
  return sendSuccess(res, null, 'Password updated successfully');
});

export const getResume = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id);
  return sendSuccess(res, user.resume, 'Resume details');
});

export const updateResume = asyncHandler(async (req, res) => {
  const allowed = [
    'headline',
    'summary',
    'skills',
    'experience',
    'education',
    'certifications',
    'projects',
    'resumeUrl',
  ];
  const updates = pick(req.body, allowed);
  const user = await User.findByIdAndUpdate(
    req.user._id,
    { $set: { resume: { ...req.user.resume?.toObject?.(), ...updates } } },
    { new: true, runValidators: true }
  );
  // Profile skills influence ranking, so refresh this seeker's applications.
  await refreshApplicantRankings(user._id, { allowAi: false });
  return sendSuccess(res, user.resume, 'Resume updated successfully');
});

const removeStoredResumeFile = async (resumeUrl) => {
  if (!resumeUrl || !resumeUrl.startsWith('/uploads/')) return;
  const fileName = path.basename(resumeUrl);
  if (!fileName || fileName.includes('..')) return;
  await unlink(path.join(uploadDir, fileName)).catch(() => {});
};

export const uploadResume = asyncHandler(async (req, res) => {
  if (!req.file) throw badRequest('Please select a PDF file to upload');

  const resumeUrl = `/uploads/${req.file.filename}`;
  const user = await User.findByIdAndUpdate(
    req.user._id,
    {
      $set: {
        'resume.resumeUrl': resumeUrl,
        'resume.resumeFileName': req.file.originalname,
        'resume.resumeUploadedAt': new Date(),
      },
    },
    { new: true, runValidators: true }
  );

  // Keep the denormalised snapshot on existing applications in sync with the
  // seeker's current CV before the old physical file is deleted below.
  await Application.updateMany({ applicant: user._id }, { $set: { resumeUrl } });

  // A new file invalidates previous extraction and AI analysis. Parse the PDF
  // once, run Gemini CV analysis once (when configured), and cache both on the
  // profile so ranking requests never re-read or re-analyse the same CV.
  const currentResume = user.resume?.toObject?.() || user.resume || {};
  const allowAi = req.aiCvAnalysisEnabled === true;
  const { analysis, candidateSkills, aiAnalysis, aiAnalyzedNow, notice } = await analyzeCvProfile({
    resume: { ...currentResume, analysis: null, aiAnalysis: null, resumeUploadedAt: null },
    resumeUrl,
    allowAi,
  });
  await syncResumeAnalysis(user._id, analysis, candidateSkills, aiAnalysis);

  // Existing applications must be re-ranked against the latest CV version.
  // AI match caches are keyed by CV hash, so unchanged jobs reuse prior results.
  await refreshApplicantRankings(user._id, { allowAi: false });

  if (
    allowAi &&
    aiAnalyzedNow &&
    shouldDeductAiCredits(req.subscriptionAccess)
  ) {
    const debitRef = `ai-cv:${user._id}:${analysis.textHash}`;
    await debitCredits({
      user: user._id,
      amount: req.aiCreditCost,
      feature: 'ai_cv_review',
      referenceId: debitRef,
      subscription: req.subscriptionAccess?.subscription?.id || null,
    });
    await recordPremiumFeatureUsage({
      user: user._id,
      role: req.user.role,
      featureKey: 'ai_cv_review',
      eventKey: operationUsageEventKey({ user: user._id, featureKey: 'ai_cv_review', referenceId: debitRef }),
      metadata: {
        source: 'ai_credit_debit',
        planSlug: req.subscriptionAccess?.plan?.slug || '',
        creditsCharged: req.aiCreditCost,
      },
    });
  }

  // Remove the previous CV only when it was stored by this upload endpoint.
  const previousUrl = req.user.resume?.resumeUrl;
  if (previousUrl && previousUrl !== resumeUrl) {
    await removeStoredResumeFile(previousUrl);
  }

  const refreshed = await User.findById(user._id);
  const uploadNotice =
    req.aiCreditInsufficient
      ? 'CV uploaded. Premium AI review was skipped because your AI credit balance is insufficient.'
      : !allowAi
        ? 'CV uploaded. Premium AI review is available with a Pro subscription.'
        : notice;
  return sendSuccess(
    res,
    refreshed.resume,
    uploadNotice ? `CV uploaded successfully. ${uploadNotice}` : 'CV uploaded successfully'
  );
});

export const deleteResume = asyncHandler(async (req, res) => {
  const previousUrl = req.user.resume?.resumeUrl;
  const user = await User.findByIdAndUpdate(
    req.user._id,
    {
      $unset: {
        'resume.resumeUrl': '',
        'resume.resumeFileName': '',
        'resume.resumeUploadedAt': '',
        'resume.analysis': '',
        'resume.aiAnalysis': '',
      },
    },
    { new: true, runValidators: true }
  );

  await Application.updateMany({ applicant: user._id }, { $set: { resumeUrl: '' } });
  await removeStoredResumeFile(previousUrl);
  await refreshApplicantRankings(user._id, { allowAi: false });
  return sendSuccess(res, user.resume, 'CV deleted successfully');
});

export const getSeekerStats = asyncHandler(async (req, res) => {
  const [totalApplications, shortlisted, interviews, savedJobs] = await Promise.all([
    Application.countDocuments({ applicant: req.user._id }),
    Application.countDocuments({ applicant: req.user._id, status: 'Shortlisted' }),
    Interview.countDocuments({ applicant: req.user._id, status: 'Upcoming' }),
    User.findById(req.user._id).select('savedJobs').then((u) => u?.savedJobs?.length || 0),
  ]);
  return sendSuccess(
    res,
    { totalApplications, shortlisted, interviews, savedJobs },
    'Seeker dashboard statistics'
  );
});

export const getSeekerAnalytics = asyncHandler(async (req, res) => {
  const applications = await Application.find({ applicant: req.user._id })
    .select('job status matchScore createdAt updatedAt')
    .populate('job', 'title companyName category location applicationDeadline')
    .sort({ createdAt: -1 })
    .lean();

  const totalApplications = applications.length;
  const statusCounts = applications.reduce((acc, item) => {
    const key = item.status || 'Unknown';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});

  const scores = applications.map((a) => Number(a.matchScore) || 0);
  const averageMatchScore = totalApplications
    ? Math.round(scores.reduce((sum, n) => sum + n, 0) / totalApplications)
    : 0;
  const bestMatchScore = scores.length ? Math.max(...scores) : 0;

  const now = new Date();
  const weekMs = 7 * 24 * 60 * 60 * 1000;
  const weeklyTrend = [];
  for (let i = 5; i >= 0; i -= 1) {
    const start = new Date(now.getTime() - (i + 1) * weekMs);
    const end = new Date(now.getTime() - i * weekMs);
    const count = applications.filter((app) => {
      const created = new Date(app.createdAt);
      return created >= start && created < end;
    }).length;
    weeklyTrend.push({
      label: start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      applications: count,
    });
  }

  const responded = applications.filter((a) => ['Shortlisted', 'Interview', 'Hired', 'Rejected', 'Under Review'].includes(a.status)).length;
  const shortlisted = statusCounts.Shortlisted || 0;
  const interviews = statusCounts.Interview || 0;
  const hired = statusCounts.Hired || 0;

  return sendSuccess(
    res,
    {
      summary: {
        totalApplications,
        averageMatchScore,
        bestMatchScore,
        responseRate: totalApplications ? Math.round((responded / totalApplications) * 100) : 0,
      },
      pipeline: {
        pending: statusCounts.Pending || 0,
        underReview: statusCounts['Under Review'] || 0,
        shortlisted,
        interview: interviews,
        hired,
        rejected: statusCounts.Rejected || 0,
      },
      outcomes: {
        shortlistRate: totalApplications ? Math.round((shortlisted / totalApplications) * 100) : 0,
        interviewRate: totalApplications ? Math.round((interviews / totalApplications) * 100) : 0,
        hireRate: totalApplications ? Math.round((hired / totalApplications) * 100) : 0,
      },
      weeklyTrend,
      recentApplications: applications.slice(0, 8).map((app) => ({
        id: app._id,
        jobId: app.job?._id,
        jobTitle: app.job?.title || 'Job',
        company: app.job?.companyName || 'Company',
        status: app.status,
        matchScore: app.matchScore ?? 0,
        createdAt: app.createdAt,
      })),
      generatedAt: new Date().toISOString(),
    },
    'Premium application analytics retrieved'
  );
});

export const getEmployerStats = asyncHandler(async (req, res) => {
  const company = req.user.company;
  const jobs = await Job.find({ postedBy: req.user._id }).select('_id');
  const jobIds = jobs.map((job) => job._id);
  const [activeJobs, totalApplicants, interviewsScheduled] = await Promise.all([
    Job.countDocuments({ postedBy: req.user._id, status: 'Active' }),
    Application.countDocuments({ job: { $in: jobIds } }),
    Interview.countDocuments({ employer: req.user._id, status: 'Upcoming' }),
  ]);
  return sendSuccess(
    res,
    { activeJobs, totalApplicants, interviewsScheduled, company },
    'Employer dashboard statistics'
  );
});

export const getEmployerAnalytics = asyncHandler(async (req, res) => {
  const jobs = await Job.find({ postedBy: req.user._id })
    .select('_id title status createdAt applicantsCount views applicationDeadline')
    .sort({ createdAt: -1 })
    .lean();
  const jobIds = jobs.map((job) => job._id);

  const [applications, interviews, topJobsAgg] = await Promise.all([
    Application.find({ job: { $in: jobIds } })
      .select('job status matchScore createdAt updatedAt')
      .lean(),
    Interview.find({ employer: req.user._id })
      .select('status dateTime job createdAt')
      .lean(),
    Application.aggregate([
      { $match: { job: { $in: jobIds } } },
      {
        $group: {
          _id: '$job',
          total: { $sum: 1 },
          shortlisted: { $sum: { $cond: [{ $eq: ['$status', 'Shortlisted'] }, 1, 0] } },
          hired: { $sum: { $cond: [{ $eq: ['$status', 'Hired'] }, 1, 0] } },
          avgScore: { $avg: '$matchScore' },
        },
      },
      { $sort: { total: -1 } },
      { $limit: 5 },
    ]),
  ]);

  const totalApplications = applications.length;
  const statusCounts = applications.reduce((acc, item) => {
    const key = item.status || 'Unknown';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});

  const now = new Date();
  const weekMs = 7 * 24 * 60 * 60 * 1000;
  const weeklyTrend = [];
  for (let i = 5; i >= 0; i -= 1) {
    const start = new Date(now.getTime() - (i + 1) * weekMs);
    const end = new Date(now.getTime() - i * weekMs);
    const count = applications.filter((app) => {
      const created = new Date(app.createdAt);
      return created >= start && created < end;
    }).length;
    weeklyTrend.push({
      label: start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      applications: count,
    });
  }

  const jobMap = new Map(jobs.map((job) => [String(job._id), job]));
  const topJobs = topJobsAgg.map((row) => {
    const job = jobMap.get(String(row._id));
    return {
      jobId: row._id,
      title: job?.title || 'Job',
      status: job?.status || 'Unknown',
      totalApplications: row.total,
      shortlisted: row.shortlisted,
      hired: row.hired,
      avgMatchScore: Math.round(row.avgScore || 0),
    };
  });

  const shortlisted = statusCounts.Shortlisted || 0;
  const hired = statusCounts.Hired || 0;
  const interviewed = statusCounts.Interview || 0;

  return sendSuccess(
    res,
    {
      summary: {
        totalJobs: jobs.length,
        activeJobs: jobs.filter((job) => job.status === 'Active').length,
        totalApplications,
        totalInterviews: interviews.length,
        upcomingInterviews: interviews.filter((item) => item.status === 'Upcoming').length,
        averageMatchScore: totalApplications
          ? Math.round(applications.reduce((sum, item) => sum + (Number(item.matchScore) || 0), 0) / totalApplications)
          : 0,
      },
      pipeline: {
        pending: statusCounts.Pending || 0,
        underReview: statusCounts['Under Review'] || 0,
        shortlisted,
        interview: interviewed,
        hired,
        rejected: statusCounts.Rejected || 0,
      },
      conversion: {
        shortlistRate: totalApplications ? Math.round((shortlisted / totalApplications) * 100) : 0,
        interviewRate: totalApplications ? Math.round((interviewed / totalApplications) * 100) : 0,
        hireRate: totalApplications ? Math.round((hired / totalApplications) * 100) : 0,
      },
      weeklyTrend,
      topJobs,
      recentApplications: applications
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        .slice(0, 8)
        .map((app) => ({
          id: app._id,
          jobTitle: jobMap.get(String(app.job))?.title || 'Job',
          status: app.status,
          matchScore: app.matchScore ?? 0,
          createdAt: app.createdAt,
        })),
      generatedAt: new Date().toISOString(),
    },
    'Premium hiring analytics retrieved'
  );
});

const safeResumeFileName = (resumeUrl) => {
  if (!resumeUrl || !resumeUrl.startsWith('/uploads/')) return null;
  const fileName = path.basename(resumeUrl);
  if (!fileName || fileName.includes('..') || fileName.includes('/') || fileName.includes('\\')) {
    return null;
  }
  return fileName;
};

const sendResumeFile = (res, resumeUrl, resumeFileName, download) => {
  const fileName = safeResumeFileName(resumeUrl);
  if (!fileName) throw notFound('CV file not found');

  const resolved = path.resolve(uploadDir, fileName);
  const base = path.resolve(uploadDir);
  if (!resolved.startsWith(`${base}${path.sep}`)) throw notFound('CV file not found');
  if (!fs.existsSync(resolved)) throw notFound('CV file not found');

  const name = path.basename(resumeFileName || fileName).replace(/["\r\n]/g, '');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Disposition',
    `${download ? 'attachment' : 'inline'}; filename="${name || 'resume.pdf'}"`
  );
  return res.sendFile(resolved);
};

export const getMyResumeFile = asyncHandler(async (req, res) => {
  const resumeUrl = req.user.resume?.resumeUrl;
  if (!resumeUrl) throw notFound('No CV uploaded');
  return sendResumeFile(res, resumeUrl, req.user.resume?.resumeFileName, req.query.download === 'true');
});

export const getApplicationResumeFile = asyncHandler(async (req, res) => {
  const application = await Application.findById(req.params.id)
    .populate('applicant', 'resume')
    .populate('job', 'postedBy');
  if (!application) throw notFound('Application not found');

  const isApplicant =
    String(application.applicant?._id || application.applicant) === String(req.user._id);
  // Older applications may not have the denormalised employer field, so also
  // trust the owning job directly.
  const isEmployer =
    String(application.employer || '') === String(req.user._id) ||
    String(application.job?.postedBy || '') === String(req.user._id);
  if (!isApplicant && !isEmployer && req.user.role !== 'admin') {
    throw forbidden('Not allowed to access this CV');
  }

  const resolved = resolveApplicantCvFile({
    resume: application.applicant?.resume || {},
    application,
    applicationId: req.params.id,
  });
  if (!resolved.ok) {
    throw notFound(
      resolved.hasReference ? 'CV file not found' : 'No CV uploaded for this application'
    );
  }

  return sendResumeFile(
    res,
    resolved.resumeUrl,
    resolved.resumeFileName,
    req.query.download === 'true'
  );
});

export const getUserById = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id).populate('company', '-verificationDocuments');
  if (!user) throw notFound('User not found');
  return sendSuccess(res, publicUser(user), 'User details');
});
