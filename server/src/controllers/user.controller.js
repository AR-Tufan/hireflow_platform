import { unlink } from 'node:fs/promises';
import path from 'node:path';
import User from '../models/User.js';
import Job from '../models/Job.js';
import Application from '../models/Application.js';
import Interview from '../models/Interview.js';
import { publicUser } from '../middleware/auth.js';
import { badRequest, conflict, notFound } from '../utils/apiError.js';
import { sendSuccess } from '../utils/response.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { uploadDir } from '../config/upload.js';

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
  ).populate('company');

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

  // Remove the previous CV only when it was stored by this upload endpoint.
  const previousUrl = req.user.resume?.resumeUrl;
  if (previousUrl && previousUrl !== resumeUrl) {
    await removeStoredResumeFile(previousUrl);
  }

  return sendSuccess(res, user.resume, 'CV uploaded successfully');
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
      },
    },
    { new: true, runValidators: true }
  );

  await removeStoredResumeFile(previousUrl);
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

export const getUserById = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id).populate('company');
  if (!user) throw notFound('User not found');
  return sendSuccess(res, publicUser(user), 'User details');
});
