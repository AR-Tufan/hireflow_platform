import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import { ApiError } from '../utils/apiError.js';

// server/uploads — resolved from this file so it works regardless of the process cwd.
export const uploadDir = fileURLToPath(new URL('../../uploads/', import.meta.url));

const MAX_CV_SIZE = 5 * 1024 * 1024;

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
