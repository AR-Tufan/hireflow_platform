import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import { ApiError } from '../utils/apiError.js';

// server/uploads — resolved from this file so it works regardless of the process cwd.
export const uploadDir = fileURLToPath(new URL('../../uploads/', import.meta.url));

const MAX_CV_SIZE = 5 * 1024 * 1024;
const MAX_LOGO_SIZE = 2 * 1024 * 1024;

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const suffix = String(file.originalname || '').match(/\.pdf$/i) ? '.pdf' : '';
    cb(null, `${req.user._id}-${Date.now()}-${randomUUID().slice(0, 8)}${suffix}`);
  },
});

export const cvUpload = multer({
  storage,
  limits: { fileSize: MAX_CV_SIZE, files: 1 },
  fileFilter: (_req, file, cb) => {
    const isPdf =
      file.mimetype === 'application/pdf' || /\.pdf$/i.test(file.originalname || '');
    if (!isPdf) return cb(new ApiError(400, 'Only PDF files are allowed for your CV'));
    return cb(null, true);
  },
});

export const logoUploadDir = path.join(uploadDir, 'logos');
mkdirSync(logoUploadDir, { recursive: true });

const LOGO_EXTENSIONS = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
};

const logoStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, logoUploadDir),
  filename: (req, file, cb) => {
    const extension = LOGO_EXTENSIONS[file.mimetype] || '.img';
    // Scope files to the company so cleanup can never unlink another company's logo.
    const scope = req.user.company || req.user._id;
    cb(null, `${scope}-${Date.now()}-${randomUUID().slice(0, 8)}${extension}`);
  },
});

export const logoUpload = multer({
  storage: logoStorage,
  limits: { fileSize: MAX_LOGO_SIZE, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!LOGO_EXTENSIONS[file.mimetype]) {
      return cb(new ApiError(400, 'Only PNG, JPG, or WebP images are allowed for your logo'));
    }
    return cb(null, true);
  },
});

const MAX_VERIFICATION_DOCUMENT_SIZE = 5 * 1024 * 1024;
const VERIFICATION_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
]);

// Verification documents stay in memory until the magic-byte check passes.
// Nothing is written to disk for a rejected upload.
export const verificationDocumentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_VERIFICATION_DOCUMENT_SIZE, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!VERIFICATION_MIME_TYPES.has(file.mimetype)) {
      return cb(
        new ApiError(400, 'Only PDF, JPG, JPEG and PNG verification documents are accepted')
      );
    }
    return cb(null, true);
  },
});

// Validate the actual file signature so a spoofed image/png mimetype cannot
// smuggle arbitrary bytes into the publicly-served logo directory.
export function detectImageExtension(buffer) {
  if (!buffer || buffer.length < 12) return null;

  const isPng =
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;
  if (isPng) return '.png';

  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (isJpeg) return '.jpg';

  const isWebp =
    buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  if (isWebp) return '.webp';

  return null;
}
