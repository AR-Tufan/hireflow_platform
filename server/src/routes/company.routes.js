import { Router } from 'express';
import { body } from 'express-validator';
import {
  listCompanies,
  getCompany,
  getMyCompany,
  createCompany,
  updateCompany,
  uploadCompanyLogo,
  getCompanyLogo,
  deleteCompany,
  uploadVerificationDocument,
  getMyVerificationDocumentFile,
  deleteMyVerificationDocument,
} from '../controllers/company.controller.js';
import { protect, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { objectIdParam } from '../validators/common.js';
import { notFound } from '../utils/apiError.js';
import { logoUpload, verificationDocumentUpload } from '../config/upload.js';

const router = Router();

const currentYear = new Date().getFullYear();

function isHttpUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return true;
  try {
    const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
    const parsed = new URL(candidate);
    return ['http:', 'https:'].includes(parsed.protocol) && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function isFoundedYear(value) {
  const raw = String(value || '').trim();
  if (!raw) return true;
  if (!/^\d{4}$/.test(raw)) return false;
  const year = Number(raw);
  return year >= 1800 && year <= currentYear;
}

function isSafeLogo(value) {
  const raw = String(value || '').trim();
  if (!raw) return true;
  if (raw.startsWith('/uploads/logos/')) {
    return /^\/uploads\/logos\/[A-Za-z0-9._-]+$/.test(raw);
  }
  return isHttpUrl(raw);
}

const profileRules = [
  body('website')
    .optional({ values: 'falsy' })
    .trim()
    .custom(isHttpUrl)
    .withMessage('Please provide a valid website URL'),
  body('industry')
    .optional({ values: 'falsy' })
    .trim()
    .isLength({ max: 120 })
    .withMessage('Industry must be 120 characters or fewer'),
  body('location')
    .optional({ values: 'falsy' })
    .trim()
    .isLength({ max: 160 })
    .withMessage('Location must be 160 characters or fewer'),
  body('size')
    .optional({ values: 'falsy' })
    .trim()
    .isLength({ max: 50 })
    .withMessage('Company size must be 50 characters or fewer'),
  body('foundedYear')
    .optional({ values: 'falsy' })
    .trim()
    .custom(isFoundedYear)
    .withMessage(`Founded year must be a four-digit year between 1800 and ${currentYear}`),
  body('about')
    .optional({ values: 'falsy' })
    .trim()
    .isLength({ max: 5000 })
    .withMessage('About company must be 5000 characters or fewer'),
  body('description')
    .optional({ values: 'falsy' })
    .trim()
    .isLength({ max: 5000 })
    .withMessage('Company description must be 5000 characters or fewer'),
  body('logo')
    .optional({ values: 'falsy' })
    .trim()
    .custom(isSafeLogo)
    .withMessage('Logo must be a valid http(s) URL or an uploaded logo path'),
  body('socialLinks')
    .optional({ values: 'falsy' })
    .isObject()
    .withMessage('Social links must be an object'),
  body('socialLinks.linkedin')
    .optional({ values: 'falsy' })
    .trim()
    .custom(isHttpUrl)
    .withMessage('Please provide a valid LinkedIn URL'),
  body('socialLinks.facebook')
    .optional({ values: 'falsy' })
    .trim()
    .custom(isHttpUrl)
    .withMessage('Please provide a valid Facebook URL'),
  body('socialLinks.twitter')
    .optional({ values: 'falsy' })
    .trim()
    .custom(isHttpUrl)
    .withMessage('Please provide a valid Twitter/X URL'),
];

const createRules = [
  body('name')
    .trim()
    .notEmpty()
    .withMessage('Company name is required')
    .isLength({ min: 2, max: 120 })
    .withMessage('Company name must be between 2 and 120 characters'),
  ...profileRules,
];

const updateRules = [
  body('name')
    .optional()
    .trim()
    .notEmpty()
    .withMessage('Company name is required')
    .isLength({ min: 2, max: 120 })
    .withMessage('Company name must be between 2 and 120 characters'),
  ...profileRules,
];

router.get('/', listCompanies);
router.get('/logo/:file', getCompanyLogo);
router.get('/me', protect, authorize('employer', 'admin'), getMyCompany);
router.get('/:id', getCompany);

router.use(protect);

router.post('/', authorize('employer', 'admin'), createRules, validate, createCompany);
router.post(
  '/me/logo',
  authorize('employer', 'admin'),
  logoUpload.single('logo'),
  uploadCompanyLogo
);
router.post(
  '/me/verification-documents',
  authorize('employer'),
  verificationDocumentUpload.single('document'),
  uploadVerificationDocument
);
router.get(
  '/me/verification-documents/:documentId/file',
  authorize('employer'),
  objectIdParam('documentId'),
  validate,
  getMyVerificationDocumentFile
);
router.delete(
  '/me/verification-documents/:documentId',
  authorize('employer'),
  objectIdParam('documentId'),
  validate,
  deleteMyVerificationDocument
);
router.put(
  '/me',
  authorize('employer', 'admin'),
  updateRules,
  validate,
  (req, res, next) => {
    if (!req.user.company) return next(notFound('You do not have a company profile yet'));
    req.params.id = req.user.company;
    next();
  },
  updateCompany
);
router.put('/:id', authorize('employer', 'admin'), objectIdParam(), updateRules, validate, updateCompany);
router.delete('/:id', authorize('employer', 'admin'), objectIdParam(), validate, deleteCompany);

export default router;
