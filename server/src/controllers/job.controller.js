import Job from '../models/Job.js';
import Company from '../models/Company.js';
import Application from '../models/Application.js';
import User from '../models/User.js';
import Notification from '../models/Notification.js';
import { badRequest, forbidden, notFound } from '../utils/apiError.js';
import { sendSuccess } from '../utils/response.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getPagination, buildMeta, parseBoolean, parseCsv } from '../utils/query.js';
import { refreshJobRankings } from '../services/rankingPersistence.service.js';

function canManageJob(req, job) {
  return req.user.role === 'admin' || String(job.postedBy) === String(req.user._id);
}

// Keep the currency marker on salary values. Existing values that already use
// Tk/BDT or ৳ are preserved; a bare amount gets the default ৳ prefix.
export function normalizeSalary(value) {
  const raw = String(value ?? '').trim();
  if (!raw || !/\d/.test(raw)) return '';
  if (/^(৳|tk\.?|bdt\.?)\s*/i.test(raw)) return raw;
  return `৳ ${raw}`;
}

function buildJobFilter(query) {
  const filter = {};
  if (query.category) filter.category = query.category;
  if (query.jobType || query.type) filter.jobType = query.jobType || query.type;
  if (query.location) filter.location = new RegExp(String(query.location), 'i');
  // Public browsing (including featured/home listings) only shows approved jobs.
  // Owners can still see all of their own jobs via ?mine=true.
  if (query.mine === 'true') {
    if (query.status) filter.status = query.status;
  } else {
    filter.status = 'Active';
  }

  const skills = parseCsv(query.skills);
  if (skills.length) filter.skills = { $in: skills };

  const featured = parseBoolean(query.featured, 'featured');
  if (featured !== undefined) filter.featured = featured;

  if (query.company) filter.company = query.company;
  if (query.q) {
    const term = String(query.q).trim();
    filter.$or = [
      { title: { $regex: term, $options: 'i' } },
      { companyName: { $regex: term, $options: 'i' } },
      { skills: { $regex: term, $options: 'i' } },
      { description: { $regex: term, $options: 'i' } },
    ];
  }
  return filter;
}

function sortOptions(sort) {
  switch (sort) {
    case 'oldest':
      return { createdAt: 1 };
    case 'salary':
      return { salaryMax: -1 };
    case 'popular':
      return { applicantsCount: -1 };
    default:
      return { createdAt: -1 };
  }
}

export const listJobs = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = buildJobFilter(req.query);

  if (req.query.mine === 'true') {
    if (!req.user) throw forbidden('Login required to view your jobs');
    filter.postedBy = req.user._id;
  }

  const [jobs, total] = await Promise.all([
    Job.find(filter)
      .sort(sortOptions(req.query.sort))
      .skip(skip)
      .limit(limit)
      .populate('company', 'name logo industry location website')
      .populate('postedBy', 'name email'),
    Job.countDocuments(filter),
  ]);

  return sendSuccess(res, jobs, 'Jobs retrieved', 200, buildMeta(total, page, limit));
});

export const getJob = asyncHandler(async (req, res) => {
  const job = await Job.findOne({ $or: [{ _id: req.params.id }, { slug: req.params.id }] })
    .populate('company', 'name logo industry location website about')
    .populate('postedBy', 'name email');
  if (!job) throw notFound('Job not found');

  job.views += 1;
  await job.save({ validateBeforeSave: false });

  const applicantCount = await Application.countDocuments({ job: job._id });
  const alreadyApplied = req.user
    ? await Application.exists({ job: job._id, applicant: req.user._id })
    : false;

  return sendSuccess(
    res,
    { ...job.toObject(), applicantCount, alreadyApplied: Boolean(alreadyApplied) },
    'Job details'
  );
});

export const createJob = asyncHandler(async (req, res) => {
  if (req.user.role === 'seeker') throw forbidden('Job seekers cannot post jobs');
  if (req.user.role === 'employer' && req.user.verificationStatus === 'pending') {
    throw forbidden('Your employer account is pending verification');
  }

  let companyId = req.body.company || req.user.company;
  if (!companyId) {
    const company = await Company.findOne({ owner: req.user._id });
    companyId = company?._id;
  }
  if (!companyId) throw badRequest('Create a company profile before posting a job');

  const company = await Company.findById(companyId);
  if (!company) throw notFound('Company not found');

  const skills = Array.isArray(req.body.skills)
    ? req.body.skills
    : String(req.body.skills || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

  const job = await Job.create({
    title: req.body.title,
    slug: req.body.slug || undefined,
    company: companyId,
    companyName: company.name,
    postedBy: req.user._id,
    category: req.body.category || 'IT & Software',
    jobType: req.body.jobType || 'Full Time',
    location: req.body.location || company.location,
    salary: normalizeSalary(req.body.salary || req.body.salaryRange || ''),
    skills,
    description: req.body.description || '',
    responsibilities: parseCsv(req.body.responsibilities),
    requirements: Array.isArray(req.body.requirements)
      ? req.body.requirements
      : req.body.description
        ? [req.body.description]
        : [],
    applicationDeadline: req.body.applicationDeadline || undefined,
    status: req.body.status || 'Active',
    featured: req.body.featured === true || req.body.featured === 'true',
  });

  return sendSuccess(res, job, 'Job published successfully', 201);
});

export const updateJob = asyncHandler(async (req, res) => {
  const job = await Job.findById(req.params.id);
  if (!job) throw notFound('Job not found');
  if (!canManageJob(req, job)) throw forbidden('Not allowed to update this job');

  const isEmployer = req.user.role === 'employer';
  const allowed = [
    'title',
    'category',
    'jobType',
    'location',
    'salary',
    'skills',
    'description',
    'responsibilities',
    'requirements',
    'applicationDeadline',
    'status',
    'featured',
  ];
  allowed.forEach((field) => {
    // Employers cannot publish/feature a job directly through an edit.
    if (isEmployer && (field === 'status' || field === 'featured')) return;
    if (req.body[field] !== undefined) {
      job[field] = field === 'salary' ? normalizeSalary(req.body[field]) : req.body[field];
    }
  });
  if (req.body.salaryRange !== undefined) {
    job.salary = normalizeSalary(req.body.salaryRange);
  }

  if (isEmployer) {
    // Any employer edit must be reviewed before the job is publicly visible again.
    job.status = 'Pending Review';
  }

  await job.save();

  if (isEmployer) {
    await Notification.create({
      user: job.postedBy,
      type: 'System',
      title: 'Job Sent for Verification',
      message: `Your changes to "${job.title}" were saved. The job is hidden from job seekers until an admin approves it.`,
      link: '/employer-jobs',
    });
  }

  return sendSuccess(
    res,
    job,
    isEmployer
      ? 'Job updated and sent for admin verification. It will be visible once approved.'
      : 'Job updated successfully'
  );
});

export const deleteJob = asyncHandler(async (req, res) => {
  const job = await Job.findById(req.params.id);
  if (!job) throw notFound('Job not found');
  if (!canManageJob(req, job)) throw forbidden('Not allowed to delete this job');

  const deletedApplications = await Application.deleteMany({ job: job._id });
  await job.deleteOne();
  return sendSuccess(
    res,
    { deletedApplications: deletedApplications.deletedCount },
    'Job deleted successfully'
  );
});

export const setJobStatus = asyncHandler(async (req, res) => {
  const job = await Job.findById(req.params.id);
  if (!job) throw notFound('Job not found');
  if (!canManageJob(req, job)) throw forbidden('Not allowed to change this job status');

  if (req.user.role === 'employer' && req.body.status === 'Active') {
    throw forbidden('An admin must verify the job before it can be published again');
  }

  job.status = req.body.status;
  await job.save({ validateBeforeSave: false });
  return sendSuccess(res, job, 'Job status updated');
});

export const flagJob = asyncHandler(async (req, res) => {
  const job = await Job.findByIdAndUpdate(
    req.params.id,
    { status: 'Flagged' },
    { new: true, runValidators: true }
  );
  if (!job) throw notFound('Job not found');
  return sendSuccess(res, job, 'Job flagged for review');
});

export const getJobApplicants = asyncHandler(async (req, res) => {
  const job = await Job.findById(req.params.id);
  if (!job) throw notFound('Job not found');
  if (!canManageJob(req, job)) throw forbidden('Not allowed to view these applicants');

  const { page, limit, skip } = getPagination(req.query);
  const filter = { job: job._id };
  if (req.query.status) filter.status = req.query.status;

  // Score sorting must use current scores, not stale denormalised values.
  if (req.query.sort === 'score') await refreshJobRankings(job);

  const sort =
    req.query.sort === 'score'
      ? { matchScore: -1, _id: 1 }
      : req.query.sort === 'oldest'
        ? { createdAt: 1, _id: 1 }
        : { createdAt: -1, _id: 1 };

  const [applications, total] = await Promise.all([
    Application.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .populate('applicant', 'name email phone location avatar resume')
      .populate('job', 'title'),
    Application.countDocuments(filter),
  ]);

  return sendSuccess(res, applications, 'Applicants retrieved', 200, buildMeta(total, page, limit));
});

export const getJobRanking = asyncHandler(async (req, res) => {
  const job = await Job.findById(req.params.id);
  if (!job) throw notFound('Job not found');
  if (!canManageJob(req, job)) throw forbidden('Not allowed to view this ranking');

  // Only applications for this job are loaded. Scores are recalculated when
  // requirements or the CV changed; unchanged CVs use persisted extraction.
  const applications = await refreshJobRankings(job, { force: req.query.force === 'true' });

  const ranked = applications.map((application, index) => {
    const applicant = application.applicant?.toObject?.() || application.applicant || {};
    const resume = applicant.resume || {};
    const ranking = application.ranking || {};
    const hasCv = Boolean(application.resumeUrl || resume.resumeUrl);

    return {
      rank: index + 1,
      applicationId: application._id,
      status: application.status,
      appliedAt: application.createdAt,
      candidate: applicant.name || 'Candidate',
      email: applicant.email || '',
      phone: applicant.phone || '',
      location: applicant.location || '',
      avatar: applicant.avatar || '',
      profile: {
        headline: resume.headline || '',
        summary: resume.summary || '',
        skills: resume.skills || [],
        experience: resume.experience || [],
        education: resume.education || [],
        projects: resume.projects || [],
      },
      matchScore: application.matchScore ?? ranking.overall ?? 0,
      skillMatch: ranking.skillMatch ?? 0,
      matchedSkills: ranking.matchedSkills || application.matchedSkills || [],
      missingSkills: ranking.missingSkills || application.missingSkills || [],
      matchedCount: ranking.matchedCount ?? 0,
      requiredCount: ranking.requiredCount ?? 0,
      relevantExperience: ranking.relevantExperience || null,
      relevantProjects: ranking.relevantProjects || null,
      educationRelevance: ranking.educationRelevance || null,
      breakdown: ranking.breakdown || [],
      explanation: ranking.explanation || '',
      extraction: ranking.extraction || null,
      calculatedAt: ranking.calculatedAt || null,
      hasCv,
      // The file itself is only reachable through the authorised CV endpoint.
      cvEndpoint: hasCv ? `/api/users/applications/${application._id}/resume` : '',
    };
  });

  return sendSuccess(res, ranked, 'Candidate ranking');
});
