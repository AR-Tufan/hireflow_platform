import { body, param } from 'express-validator';

export const emailRule = (field = 'email') =>
  body(field)
    .trim()
    .notEmpty()
    .withMessage('Email is required')
    .isEmail()
    .withMessage('Please provide a valid email')
    .normalizeEmail();

export const passwordRule = (field = 'password') =>
  body(field)
    .notEmpty()
    .withMessage('Password is required')
    .isLength({ min: 6 })
    .withMessage('Password must be at least 6 characters');

export const confirmPasswordRule = (field = 'confirmPassword', target = 'password') =>
  body(field)
    .optional()
    .custom((value, { req }) => value === req.body[target])
    .withMessage('Passwords do not match');

export const objectIdParam = (name = 'id') =>
  param(name).isMongoId().withMessage(`Invalid ${name}`);

const sanitizeSkillList = (value) => {
  if (Array.isArray(value)) return value.filter(Boolean).map((s) => String(s).trim()).filter(Boolean);
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
};

export const parseSkills = body('skills').optional().customSanitizer(sanitizeSkillList);
export const parsePreferredSkills = body('preferredSkills')
  .optional()
  .customSanitizer(sanitizeSkillList);
