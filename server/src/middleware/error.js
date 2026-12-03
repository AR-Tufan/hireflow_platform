import mongoose from 'mongoose';
import multer from 'multer';
import { ApiError } from '../utils/apiError.js';
import { sendError } from '../utils/response.js';
import { env } from '../config/env.js';

function handleMongooseError(err) {
  if (err instanceof mongoose.Error.ValidationError) {
    const details = Object.values(err.errors).map((e) => ({
      field: e.path,
      message: e.message,
    }));
    return new ApiError(400, 'Validation failed', details);
  }

  if (err instanceof mongoose.Error.CastError) {
    return new ApiError(400, `Invalid value for field "${err.path}"`);
  }

  if (err.code === 11000) {
    const fields = Object.keys(err.keyPattern || {}).join(', ') || 'field';
    return new ApiError(409, `Duplicate value for ${fields}`);
  }

  return null;
}

export function notFoundHandler(req, res) {
  return sendError(res, 404, `Route ${req.method} ${req.originalUrl} not found`);
}

export function errorHandler(err, req, res, next) {
  let error = err;

  if (!(error instanceof ApiError)) {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        const message =
          err.field === 'logo'
            ? 'Your company logo must be 2MB or smaller'
            : err.field === 'document'
              ? 'Verification documents must be 5MB or smaller'
              : 'Your CV must be 5MB or smaller';
        error = new ApiError(400, message);
      } else {
        error = new ApiError(400, err.message);
      }
    } else {
      error = handleMongooseError(err) || new ApiError(500, 'Something went wrong');
    }
  }

  if (error.statusCode >= 500) console.error('[error]', err);

  const response = { success: false, message: error.message };
  if (error.details) response.details = error.details;
  if (env.nodeEnv === 'development' && error.statusCode >= 500) response.stack = err.stack;

  return res.status(error.statusCode).json(response);
}
