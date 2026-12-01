import { Router } from 'express';
import { body } from 'express-validator';
import {
  listCompanies,
  getCompany,
  getMyCompany,
  createCompany,
  updateCompany,
  deleteCompany,
} from '../controllers/company.controller.js';
import { protect, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { objectIdParam } from '../validators/common.js';

const router = Router();

router.get('/', listCompanies);
router.get('/me', protect, authorize('employer', 'admin'), getMyCompany);
router.get('/:id', getCompany);

router.use(protect);
router.post(
  '/',
  [body('name').trim().notEmpty().withMessage('Company name is required')],
  validate,
  createCompany
);
router.put(
  '/me',
  (req, res, next) => {
    req.params.id = req.user.company;
    next();
  },
  updateCompany
);
router.put('/:id', objectIdParam(), validate, updateCompany);
router.delete('/:id', objectIdParam(), validate, deleteCompany);

export default router;
