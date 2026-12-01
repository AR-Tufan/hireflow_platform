import { validationResult } from 'express-validator';
import { badRequest } from '../utils/apiError.js';

export const validate = (req, res, next) => {
  const result = validationResult(req);
  if (result.isEmpty()) return next();

  const details = result.array().map((error) => ({
    field: error.path || error.param,
    message: error.msg,
  }));
  return next(badRequest('Validation failed', details));
};
