import Company from '../models/Company.js';
import User from '../models/User.js';
import Job from '../models/Job.js';
import { forbidden, notFound } from '../utils/apiError.js';
import { sendSuccess } from '../utils/response.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getPagination, buildMeta } from '../utils/query.js';

function canManageCompany(req, company) {
  return req.user.role === 'admin' || String(company.owner) === String(req.user._id);
}

export const listCompanies = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = {};
  if (req.query.industry) filter.industry = req.query.industry;
  if (req.query.location) filter.location = new RegExp(String(req.query.location), 'i');
  if (req.query.verified === 'true') filter.isVerified = true;

  const [companies, total] = await Promise.all([
    Company.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('owner', 'name email role'),
    Company.countDocuments(filter),
  ]);

  return sendSuccess(res, companies, 'Companies retrieved', 200, buildMeta(total, page, limit));
});

export const getCompany = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const company = await Company.findOne({ $or: [{ _id: id }, { slug: id }] }).populate(
    'owner',
    'name email role'
  );
  if (!company) throw notFound('Company not found');

  const jobCount = await Job.countDocuments({ company: company._id, status: 'Active' });
  return sendSuccess(res, { ...company.toObject(), activeJobs: jobCount }, 'Company details');
});

export const getMyCompany = asyncHandler(async (req, res) => {
  if (!req.user.company) throw notFound('You do not have a company profile yet');
  const company = await Company.findById(req.user.company);
  if (!company) throw notFound('Company not found');
  return sendSuccess(res, company, 'My company');
});

export const createCompany = asyncHandler(async (req, res) => {
  if (req.user.role !== 'employer' && req.user.role !== 'admin') {
    throw forbidden('Only employers can create a company profile');
  }
  if (req.user.company) throw forbidden('You already have a company profile');

  const company = await Company.create({ ...req.body, owner: req.user._id });
  req.user.company = company._id;
  req.user.companyName = company.name;
  await req.user.save({ validateBeforeSave: false });

  return sendSuccess(res, company, 'Company created successfully', 201);
});

export const updateCompany = asyncHandler(async (req, res) => {
  const company = await Company.findById(req.params.id);
  if (!company) throw notFound('Company not found');
  if (!canManageCompany(req, company)) throw forbidden('Not allowed to update this company');

  const allowed = [
    'name',
    'website',
    'industry',
    'location',
    'size',
    'foundedYear',
    'about',
    'description',
    'logo',
    'socialLinks',
  ];
  allowed.forEach((field) => {
    if (req.body[field] !== undefined) company[field] = req.body[field];
  });
  if (req.body.aboutCompany && !req.body.about) company.about = req.body.aboutCompany;
  await company.save();

  return sendSuccess(res, company, 'Company updated successfully');
});

export const deleteCompany = asyncHandler(async (req, res) => {
  const company = await Company.findById(req.params.id);
  if (!company) throw notFound('Company not found');
  if (!canManageCompany(req, company)) throw forbidden('Not allowed to delete this company');

  await Job.deleteMany({ company: company._id });
  await User.updateMany({ company: company._id }, { $set: { company: null } });
  await company.deleteOne();
  return sendSuccess(res, null, 'Company and its jobs deleted');
});
