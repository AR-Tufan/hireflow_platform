import User from '../models/User.js';
import Company from '../models/Company.js';
import Job from '../models/Job.js';
import Application from '../models/Application.js';
import Interview from '../models/Interview.js';
import Notification from '../models/Notification.js';
import { badRequest, notFound } from '../utils/apiError.js';
import { sendSuccess } from '../utils/response.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getPagination, buildMeta, parseBoolean } from '../utils/query.js';
import {
  findVerificationDocument,
  sendVerificationDocumentFile,
  serializeDocument,
} from '../utils/verificationDocuments.js';
import { reconcilePendingPayments } from '../services/payment.service.js';

export const getAdminStats = asyncHandler(async (req, res) => {
  const [
    totalUsers,
    jobSeekers,
    employers,
    activeJobs,
    suspendedUsers,
    pendingEmployers,
    totalApplications,
    flaggedJobs,
    pendingJobs,
  ] = await Promise.all([
    User.countDocuments(),
    User.countDocuments({ role: 'seeker' }),
    User.countDocuments({ role: 'employer' }),
    Job.countDocuments({ status: 'Active' }),
    User.countDocuments({ isActive: false }),
    User.countDocuments({ role: 'employer', verificationStatus: 'pending' }),
    Application.countDocuments(),
    Job.countDocuments({ status: 'Flagged' }),
    Job.countDocuments({ status: 'Pending Review' }),
  ]);

  return sendSuccess(
    res,
    {
      totalUsers,
      jobSeekers,
      employers,
      activeJobs,
      suspendedUsers,
      pendingEmployers,
      totalApplications,
      flaggedJobs,
      pendingJobs,
    },
    'Platform statistics'
  );
});

export const listUsers = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = {};
  if (req.query.role) filter.role = req.query.role;
  const isActive = parseBoolean(req.query.isActive, 'isActive');
  if (isActive !== undefined) filter.isActive = isActive;
  if (req.query.q) filter.name = new RegExp(String(req.query.q), 'i');

  const [users, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('company', 'name'),
    User.countDocuments(filter),
  ]);

  return sendSuccess(res, users, 'Users retrieved', 200, buildMeta(total, page, limit));
});

export const getRecentRegistrations = asyncHandler(async (req, res) => {
  const users = await User.find()
    .sort({ createdAt: -1 })
    .limit(Number(req.query.limit) || 5)
    .select('name email role isActive verificationStatus createdAt');
  return sendSuccess(res, users, 'Recent registrations');
});

export const setUserStatus = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw notFound('User not found');
  if (user.role === 'admin') throw notFound('Admin accounts cannot be modified here');

  user.isActive =
    typeof req.body.isActive === 'boolean'
      ? req.body.isActive
      : String(req.body.status || '').toLowerCase() === 'active';
  await user.save({ validateBeforeSave: false });

  await Notification.create({
    user: user._id,
    type: 'System',
    title: user.isActive ? 'Account Activated' : 'Account Suspended',
    message: user.isActive
      ? 'Your account has been reactivated.'
      : 'Your account has been suspended by an administrator.',
  });

  return sendSuccess(res, user, `User ${user.isActive ? 'activated' : 'suspended'} successfully`);
});

export const listEmployers = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = { role: 'employer' };
  if (req.query.verificationStatus) filter.verificationStatus = req.query.verificationStatus;
  if (req.query.q) {
    const pattern = new RegExp(String(req.query.q), 'i');
    filter.$or = [{ name: pattern }, { companyName: pattern }];
  }

  const [users, total] = await Promise.all([
    User.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .select(
        'name email companyName company verificationStatus verificationRejectionReason isActive createdAt'
      )
      .populate('company', 'name industry location website isVerified'),
    User.countDocuments(filter),
  ]);

  return sendSuccess(res, users, 'Employers retrieved', 200, buildMeta(total, page, limit));
});

export const verifyEmployer = asyncHandler(async (req, res) => {
  const decision = String(req.body.status || req.body.decision || '').toLowerCase();
  const verificationStatus = decision === 'reject' ? 'rejected' : 'verified';
  const rejectionReason =
    verificationStatus === 'rejected' ? String(req.body.reason || '').trim().slice(0, 500) : '';

  const user = await User.findOne({ _id: req.params.id, role: 'employer' });
  if (!user) throw notFound('Employer not found');
  user.verificationStatus = verificationStatus;
  user.verificationRejectionReason = rejectionReason;
  await user.save({ validateBeforeSave: false });

  if (user.company) {
    const company = await Company.findById(user.company);
    if (company) {
      company.isVerified = verificationStatus === 'verified';
      (company.verificationDocuments || []).forEach((document) => {
        document.status = verificationStatus;
        document.rejectionReason = rejectionReason;
        document.reviewedAt = new Date();
      });
      await company.save();
    }
  }

  await Notification.create({
    user: user._id,
    type: 'System',
    title: verificationStatus === 'verified' ? 'Company Verified' : 'Verification Rejected',
    message:
      verificationStatus === 'verified'
        ? 'Your employer account has been verified. You can now post jobs.'
        : rejectionReason
          ? `Your employer verification was rejected. Reason: ${rejectionReason}`
          : 'Your employer verification was rejected. Please check your details and try again.',
  });

  return sendSuccess(res, user, `Employer ${verificationStatus} successfully`);
});

export const getEmployerDocuments = asyncHandler(async (req, res) => {
  const employer = await User.findOne({ _id: req.params.id, role: 'employer' }).select(
    'name email companyName company verificationStatus verificationRejectionReason createdAt'
  );
  if (!employer) throw notFound('Employer not found');

  const company = employer.company ? await Company.findById(employer.company) : null;
  const documents = company
    ? (company.verificationDocuments || []).map((document) => serializeDocument(document))
    : [];

  return sendSuccess(
    res,
    {
      employer: {
        _id: employer._id,
        name: employer.name,
        email: employer.email,
        companyName: employer.companyName,
        verificationStatus: employer.verificationStatus,
        verificationRejectionReason: employer.verificationRejectionReason || '',
        createdAt: employer.createdAt,
      },
      company: company
        ? {
            _id: company._id,
            name: company.name,
            industry: company.industry,
            location: company.location,
            website: company.website,
            isVerified: company.isVerified,
          }
        : null,
      documents,
    },
    'Employer verification documents'
  );
});

export const getEmployerDocumentFile = asyncHandler(async (req, res) => {
  const employer = await User.findOne({ _id: req.params.id, role: 'employer' }).select('company');
  if (!employer) throw notFound('Employer not found');

  const company = employer.company ? await Company.findById(employer.company) : null;
  if (!company) throw notFound('Company profile not found');

  const document = findVerificationDocument(company, req.params.documentId);
  if (!document) throw notFound('Verification document not found');

  return sendVerificationDocumentFile(res, document, req.query.download === 'true');
});

export const listAdminJobs = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = {};
  if (req.query.status) filter.status = req.query.status;

  const [jobs, total] = await Promise.all([
    Job.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('company', 'name')
      .populate('postedBy', 'name email'),
    Job.countDocuments(filter),
  ]);

  return sendSuccess(res, jobs, 'Jobs retrieved', 200, buildMeta(total, page, limit));
});

export const removeJob = asyncHandler(async (req, res) => {
  const job = await Job.findById(req.params.id);
  if (!job) throw notFound('Job not found');

  await Application.deleteMany({ job: job._id });
  await job.deleteOne();
  return sendSuccess(res, null, 'Job removed successfully');
});

export const reviewJob = asyncHandler(async (req, res) => {
  const decision = String(req.body.status || req.body.decision || '').toLowerCase();
  const approved = ['approve', 'approved', 'verify', 'verified'].includes(decision);
  const rejected = ['reject', 'rejected'].includes(decision);
  if (!approved && !rejected) throw badRequest('Invalid job review decision');

  const job = await Job.findById(req.params.id);
  if (!job) throw notFound('Job not found');

  job.status = approved ? 'Active' : 'Draft';
  await job.save({ validateBeforeSave: false });

  const reason = String(req.body.reason || '').trim();
  await Notification.create({
    user: job.postedBy,
    type: 'System',
    title: approved ? 'Job Verified' : 'Job Verification Rejected',
    message: approved
      ? `Your job "${job.title}" was verified and is now visible to job seekers.`
      : `Your job "${job.title}" was not approved.${reason ? ` Reason: ${reason}` : ' Please update it and resubmit for verification.'}`,
    link: '/employer-jobs',
  });

  return sendSuccess(res, job, `Job ${approved ? 'approved' : 'rejected'} successfully`);
});

export const getReports = asyncHandler(async (req, res) => {
  const [applicationsByStatus, jobsByCategory, totalJobs, totalInterviews] = await Promise.all([
    Application.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 } } },
      { $project: { status: '$_id', count: 1, _id: 0 } },
    ]),
    Job.aggregate([
      { $group: { _id: '$category', count: { $sum: 1 } } },
      { $project: { category: '$_id', count: 1, _id: 0 } },
    ]),
    Job.countDocuments(),
    Interview.countDocuments(),
  ]);

  const months = [];
  for (let i = 5; i >= 0; i -= 1) {
    const start = new Date();
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
    start.setMonth(start.getMonth() - i);
    const end = new Date(start);
    end.setMonth(end.getMonth() + 1);
    months.push({
      month: start.toLocaleString('en-US', { month: 'short', year: 'numeric' }),
      users: await User.countDocuments({ createdAt: { $gte: start, $lt: end } }),
      jobs: await Job.countDocuments({ createdAt: { $gte: start, $lt: end } }),
      applications: await Application.countDocuments({ createdAt: { $gte: start, $lt: end } }),
    });

  }

  return sendSuccess(
    res,
    { applicationsByStatus, jobsByCategory, totalJobs, totalInterviews, monthlyActivity: months },
    'Platform reports'
  );
});

export const reconcilePayments = asyncHandler(async (req, res) => {
  const result = await reconcilePendingPayments({
    olderThanMs: req.body.olderThanMs,
    limit: req.body.limit,
    actor: req.user,
  });
  return sendSuccess(res, result, 'Payment reconciliation completed');
});
