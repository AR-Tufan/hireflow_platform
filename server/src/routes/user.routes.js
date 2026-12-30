import { Router } from 'express';
import { body } from 'express-validator';
import {
  updateMe,
  changePassword,
  getResume,
  updateResume,
  uploadResume,
  deleteResume,
  getSeekerStats,
  getSeekerAnalytics,
  getEmployerStats,
  getEmployerAnalytics,
  getMyResumeFile,
  getApplicationResumeFile,
  getUserById,
} from '../controllers/user.controller.js';
import { protect } from '../middleware/auth.js';
import { cvUpload } from '../config/upload.js';
import { validate } from '../middleware/validate.js';
import { objectIdParam, passwordRule } from '../validators/common.js';
import { gateAiCvAnalysis, requirePremiumFeature } from '../middleware/premium.js';

const router = Router();

router.use(protect);

router.patch('/me', updateMe);
router.patch('/me/password', [passwordRule('currentPassword'), passwordRule('newPassword')], validate, changePassword);
router.get('/me/resume', getResume);
router.get('/me/resume/file', getMyResumeFile);
router.put('/me/resume', updateResume);
router.post('/me/resume/upload', gateAiCvAnalysis(), cvUpload.single('resume'), uploadResume);
router.delete('/me/resume', deleteResume);
router.get('/applications/:id/resume', objectIdParam(), validate, getApplicationResumeFile);
router.get('/me/stats', getSeekerStats);
router.get('/me/seeker-analytics', requirePremiumFeature('application_analytics'), getSeekerAnalytics);
router.get('/me/employer-stats', getEmployerStats);
router.get('/me/employer-analytics', requirePremiumFeature('hiring_analytics'), getEmployerAnalytics);
router.get('/:id', objectIdParam(), validate, getUserById);

export default router;
