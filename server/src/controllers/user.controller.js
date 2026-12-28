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
    await debitCredits({
      user: user._id,
      amount: req.aiCreditCost,
      feature: 'ai_cv_review',
      referenceId: `ai-cv:${user._id}:${analysis.textHash}`,
      subscription: req.subscriptionAccess?.subscription?.id || null,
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
