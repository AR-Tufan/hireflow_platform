import { readFile, rename, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import Company from '../models/Company.js';
import User from '../models/User.js';
import Job from '../models/Job.js';
import { badRequest, forbidden, notFound } from '../utils/apiError.js';
import { sendSuccess } from '../utils/response.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getPagination, buildMeta } from '../utils/query.js';
import { detectImageExtension, logoUploadDir } from '../config/upload.js';
import {
  deleteStoredDocument,
  findVerificationDocument,
  sendVerificationDocumentFile,
  storeVerificationDocument,
} from '../utils/verificationDocuments.js';

const COMPANY_FIELDS = [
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

const LOGO_MIME_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function canManageCompany(req, company) {
  return req.user.role === 'admin' || String(company.owner) === String(req.user._id);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isUploadedLogoPath(value) {
  const raw = String(value || '');
  return /^\/uploads\/logos\/[A-Za-z0-9._-]+$/.test(raw) && !raw.includes('..');
}

function isCompanyLogoPath(value, companyId) {
  return Boolean(companyId) && isUploadedLogoPath(value) && String(value).startsWith(`/uploads/logos/${companyId}-`);
}

function assertClientLogoAllowed(value, company) {
  const raw = String(value ?? '').trim();
  if (!raw || !isUploadedLogoPath(raw)) return;
  // Clients may keep the current logo or reference one of their own uploads,
  // but they must never point the profile at another company's stored file.
  if (company && (raw === company.logo || isCompanyLogoPath(raw, company._id))) return;
  throw badRequest('Logo must be a valid http(s) URL or your uploaded company logo');
}

function applyCompanyFields(company, body) {
  COMPANY_FIELDS.forEach((field) => {
    if (body[field] === undefined) return;

    if (field === 'socialLinks') {
      if (!isPlainObject(body.socialLinks)) return;
      company.socialLinks = {
        linkedin: body.socialLinks.linkedin ?? company.socialLinks?.linkedin ?? '',
        facebook: body.socialLinks.facebook ?? company.socialLinks?.facebook ?? '',
        twitter: body.socialLinks.twitter ?? company.socialLinks?.twitter ?? '',
      };
      return;
    }

    company[field] = body[field];
  });
}

async function removeStoredLogo(logoUrl, companyId) {
  if (!isUploadedLogoPath(logoUrl) || !companyId) return;
  const fileName = path.basename(String(logoUrl));
  // Only files created for this company by the logo upload endpoint are safe
  // to delete; this prevents cross-company file removal through profile data.
  if (!fileName.startsWith(`${String(companyId)}-`)) return;
  await unlink(path.join(logoUploadDir, fileName)).catch(() => {});
}

export const listCompanies = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = {};
  if (req.query.industry) filter.industry = req.query.industry;
  if (req.query.location) filter.location = new RegExp(String(req.query.location), 'i');
  if (req.query.verified === 'true') filter.isVerified = true;

  const [companies, total] = await Promise.all([
    Company.find(filter)
      .select('-verificationDocuments')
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
  const company = await Company.findOne({ $or: [{ _id: id }, { slug: id }] })
    .select('-verificationDocuments')
    .populate('owner', 'name email role');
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

export const uploadVerificationDocument = asyncHandler(async (req, res) => {
  const company = req.user.company ? await Company.findById(req.user.company) : null;
  if (!company) throw notFound('You do not have a company profile yet');
  if ((company.verificationDocuments?.length || 0) >= 10) {
    throw badRequest('You can upload up to 10 verification documents');
  }

  const stored = await storeVerificationDocument(req.file);
  company.verificationDocuments.push(stored);

  try {
    await company.save();
  } catch (error) {
    await deleteStoredDocument(stored.storedName).catch(() => {});
    throw error;
  }

  return sendSuccess(res, company, 'Verification document uploaded successfully', 201);
});

export const getMyVerificationDocumentFile = asyncHandler(async (req, res) => {
  const company = req.user.company ? await Company.findById(req.user.company) : null;
  if (!company) throw notFound('You do not have a company profile yet');

  const document = findVerificationDocument(company, req.params.documentId);
  if (!document) throw notFound('Verification document not found');

  return sendVerificationDocumentFile(res, document, req.query.download === 'true');
});

export const deleteMyVerificationDocument = asyncHandler(async (req, res) => {
  const company = req.user.company ? await Company.findById(req.user.company) : null;
  if (!company) throw notFound('You do not have a company profile yet');

  const document = findVerificationDocument(company, req.params.documentId);
  if (!document) throw notFound('Verification document not found');

  company.verificationDocuments.pull(document._id);
  await company.save();
  await deleteStoredDocument(document.storedName).catch(() => {});

  return sendSuccess(res, company, 'Verification document removed successfully');
});

export const createCompany = asyncHandler(async (req, res) => {
  if (req.user.role !== 'employer' && req.user.role !== 'admin') {
    throw forbidden('Only employers can create a company profile');
  }
  if (req.user.company) throw forbidden('You already have a company profile');

  const company = new Company({ owner: req.user._id });
  // Only copy fields that are part of the company profile schema. This keeps
  // privileged fields such as owner and isVerified out of mass assignment.
  assertClientLogoAllowed(req.body.logo, null);
  applyCompanyFields(company, req.body);
  await company.save();

  req.user.company = company._id;
  req.user.companyName = company.name;
  await req.user.save({ validateBeforeSave: false });

  return sendSuccess(res, company, 'Company created successfully', 201);
});

export const updateCompany = asyncHandler(async (req, res) => {
  const company = await Company.findById(req.params.id);
  if (!company) throw notFound('Company not found');
  if (!canManageCompany(req, company)) throw forbidden('Not allowed to update this company');

  const previousName = company.name;
  const previousLogo = company.logo;

  assertClientLogoAllowed(req.body.logo, company);
  applyCompanyFields(company, req.body);
  if (req.body.aboutCompany && !req.body.about) company.about = req.body.aboutCompany;
  await company.save();

  if (previousLogo !== company.logo) await removeStoredLogo(previousLogo, company._id);

  if (previousName !== company.name) {
    await User.updateOne({ _id: company.owner }, { $set: { companyName: company.name } });
  }

  return sendSuccess(res, company, 'Company updated successfully');
});

export const uploadCompanyLogo = asyncHandler(async (req, res) => {
  if (!req.file) throw badRequest('Please select an image file to upload');

  const company = req.user.company ? await Company.findById(req.user.company) : null;
  if (!company) {
    await unlink(req.file.path).catch(() => {});
    throw notFound('You do not have a company profile yet');
  }

  let buffer;
  try {
    buffer = await readFile(req.file.path);
  } catch {
    await unlink(req.file.path).catch(() => {});
    throw badRequest('The uploaded image could not be read');
  }

  const detectedExtension = detectImageExtension(buffer);
  if (!detectedExtension) {
    await unlink(req.file.path).catch(() => {});
    throw badRequest('The uploaded file is not a valid PNG, JPG, or WebP image');
  }

  const storedExtension = path.extname(req.file.filename).toLowerCase();
  let fileName = req.file.filename;
  if (storedExtension !== detectedExtension) {
    fileName = `${path.basename(req.file.filename, storedExtension)}${detectedExtension}`;
    await rename(req.file.path, path.join(logoUploadDir, fileName));
  }

  const previousLogo = company.logo;
  company.logo = `/uploads/logos/${fileName}`;
  try {
    await company.save();
  } catch (error) {
    await unlink(path.join(logoUploadDir, fileName)).catch(() => {});
    throw error;
  }
  await removeStoredLogo(previousLogo, company._id);

  return sendSuccess(res, company, 'Company logo uploaded successfully');
});

export const getCompanyLogo = asyncHandler(async (req, res) => {
  const fileName = String(req.params.file || '');
  if (
    !fileName ||
    fileName.includes('..') ||
    fileName.includes('/') ||
    fileName.includes('\\')
  ) {
    throw notFound('Logo not found');
  }

  const contentType = LOGO_MIME_TYPES[path.extname(fileName).toLowerCase()];
  if (!contentType) throw notFound('Logo not found');

  const resolved = path.resolve(logoUploadDir, fileName);
  const base = path.resolve(logoUploadDir);
  if (!resolved.startsWith(`${base}${path.sep}`) || !existsSync(resolved)) {
    throw notFound('Logo not found');
  }

  res.setHeader('Content-Type', contentType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  return res.sendFile(resolved);
});

export const deleteCompany = asyncHandler(async (req, res) => {
  const company = await Company.findById(req.params.id);
  if (!company) throw notFound('Company not found');
  if (!canManageCompany(req, company)) throw forbidden('Not allowed to delete this company');

  const logo = company.logo;
  const verificationDocuments = (company.verificationDocuments || []).map((document) => ({
    storedName: document.storedName,
  }));
  await Job.deleteMany({ company: company._id });
  await User.updateMany({ company: company._id }, { $set: { company: null } });
  await company.deleteOne();
  await removeStoredLogo(logo, company._id);
  await Promise.all(
    verificationDocuments.map((document) =>
      deleteStoredDocument(document.storedName).catch(() => {})
    )
  );
  return sendSuccess(res, null, 'Company and its jobs deleted');
});
