import SavedJob from '../models/SavedJob.js';
import Job from '../models/Job.js';
import { badRequest, notFound } from '../utils/apiError.js';
import { sendSuccess } from '../utils/response.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getPagination, buildMeta } from '../utils/query.js';

export const listSavedJobs = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = { user: req.user._id };

  const [saved, total] = await Promise.all([
    SavedJob.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate({
        path: 'job',
        populate: { path: 'company', select: 'name logo industry location' },
      }),
    SavedJob.countDocuments(filter),
  ]);

  const jobs = saved.map((item) => item.job).filter(Boolean);
  return sendSuccess(res, jobs, 'Saved jobs retrieved', 200, buildMeta(total, page, limit));
});

export const saveJob = asyncHandler(async (req, res) => {
  const jobId = req.params.jobId || req.body.job;
  const job = await Job.findById(jobId);
  if (!job) throw notFound('Job not found');

  const existing = await SavedJob.findOne({ user: req.user._id, job: job._id });
  if (existing) throw badRequest('Job is already saved');

  const saved = await SavedJob.create({ user: req.user._id, job: job._id });
  return sendSuccess(res, saved, 'Job saved successfully', 201);
});

export const unsaveJob = asyncHandler(async (req, res) => {
  const jobId = req.params.jobId || req.body.job;
  const result = await SavedJob.deleteOne({ user: req.user._id, job: jobId });
  if (!result.deletedCount) throw notFound('Saved job not found');
  return sendSuccess(res, null, 'Job removed from saved jobs');
});

export const toggleSavedJob = asyncHandler(async (req, res) => {
  const jobId = req.params.jobId || req.body.job;
  const job = await Job.findById(jobId);
  if (!job) throw notFound('Job not found');

  const existing = await SavedJob.findOne({ user: req.user._id, job: job._id });
  if (existing) {
    await existing.deleteOne();
    return sendSuccess(res, { saved: false }, 'Job removed from saved jobs');
  }
  await SavedJob.create({ user: req.user._id, job: job._id });
  return sendSuccess(res, { saved: true }, 'Job saved successfully');
});
