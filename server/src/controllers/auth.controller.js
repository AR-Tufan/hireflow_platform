import crypto from 'node:crypto';
import User from '../models/User.js';
import Company from '../models/Company.js';
import { signToken, publicUser } from '../middleware/auth.js';
import { badRequest, unauthorized, notFound, conflict } from '../utils/apiError.js';
import { sendSuccess } from '../utils/response.js';
import { asyncHandler } from '../utils/asyncHandler.js';

function normalizeRegisterBody(body, role) {
  const email = String(body.email || '').trim().toLowerCase();
  const password = body.password || '';
  const confirmPassword = body.confirmPassword ?? body.password_confirmation;
  return { email, password, confirmPassword, role };
}

function assertPasswordsMatch(password, confirmPassword) {
  if (confirmPassword !== undefined && password !== confirmPassword) {
    throw badRequest('Password and confirm password do not match');
  }
}

async function ensureEmailAvailable(email) {
  if (await User.findOne({ email })) throw conflict('An account with this email already exists');
}

export const registerSeeker = asyncHandler(async (req, res) => {
  const { email, password, confirmPassword } = normalizeRegisterBody(req.body, 'seeker');
  assertPasswordsMatch(password, confirmPassword);
  await ensureEmailAvailable(email);

  const user = await User.create({
    name: req.body.name || req.body.fullName,
    email,
    password,
    role: 'seeker',
    phone: req.body.phone || '',
    location: req.body.location || '',
    resume: {
      skills: req.body.skills || [],
      summary: req.body.professionalSummary || req.body.summary || '',
    },
  });

  const token = signToken(user);
  return sendSuccess(res, { token, user: publicUser(user) }, 'Registered successfully', 201);
});

export const registerEmployer = asyncHandler(async (req, res) => {
  const { email, password, confirmPassword } = normalizeRegisterBody(req.body, 'employer');
  assertPasswordsMatch(password, confirmPassword);
  await ensureEmailAvailable(email);

  const companyName = String(req.body.companyName || '').trim();
  if (!companyName) throw badRequest('Company name is required');
  if (await Company.findOne({ name: companyName })) {
    throw conflict('A company with this name is already registered');
  }

  const user = await User.create({
    name: req.body.contactPerson || req.body.name || companyName,
    email,
    password,
    role: 'employer',
    companyName,
    phone: req.body.phone || '',
    location: req.body.location || 'Dhaka, Bangladesh',
    verificationStatus: 'pending',
  });

  let company;
  try {
    company = await Company.create({
      name: companyName,
      owner: user._id,
      website: req.body.website || '',
      industry: req.body.industry || 'Technology & Software',
      location: req.body.location || 'Dhaka, Bangladesh',
      about: req.body.about || req.body.aboutCompany || '',
    });
  } catch (err) {
    await User.deleteOne({ _id: user._id });
    throw err;
  }

  user.company = company._id;
  await user.save({ validateBeforeSave: false });

  const token = signToken(user);
  return sendSuccess(
    res,
    { token, user: publicUser(user), company },
    'Company registered. Verification is pending.',
    201
  );
});

export const register = asyncHandler(async (req, res) => {
  const role = req.body.role === 'employer' ? 'employer' : 'seeker';
  if (role === 'employer') {
    req.body.companyName = req.body.companyName || req.body.name;
    return registerEmployer(req, res);
  }
  req.body.name = req.body.name || req.body.fullName;
  return registerSeeker(req, res);
});

export const login = asyncHandler(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = req.body.password || '';

  const user = await User.findOne({ email }).select('+password');
  if (!user || !(await user.comparePassword(password))) {
    throw unauthorized('Invalid email or password');
  }
  if (user.isActive === false) throw unauthorized('This account has been suspended');

  user.lastLoginAt = new Date();
  await user.save({ validateBeforeSave: false });

  const token = signToken(user);
  const populated = await User.findById(user._id).populate('company', '-verificationDocuments');
  return sendSuccess(res, { token, user: publicUser(populated) }, 'Logged in successfully');
});

export const logout = asyncHandler(async (req, res) => {
  res.clearCookie('token');
  return sendSuccess(res, null, 'Logged out successfully');
});

export const me = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).populate('company', '-verificationDocuments');
  return sendSuccess(res, publicUser(user), 'Current user');
});

export const forgotPassword = asyncHandler(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const user = await User.findOne({ email });
  if (!user) throw notFound('No account found with this email');

  const resetToken = crypto.randomBytes(32).toString('hex');
  user.passwordResetToken = crypto.createHash('sha256').update(resetToken).digest('hex');
  user.passwordResetExpires = new Date(Date.now() + 30 * 60 * 1000);
  await user.save({ validateBeforeSave: false });

  const payload = { message: 'Password reset token generated. It is valid for 30 minutes.' };
  if (process.env.NODE_ENV !== 'production') payload.resetToken = resetToken;
  return sendSuccess(res, payload, 'Password reset token created');
});

export const resetPassword = asyncHandler(async (req, res) => {
  const token = String(req.body.token || req.body.resetToken || '');
  const password = req.body.password || req.body.newPassword || '';
  const confirmPassword = req.body.confirmPassword ?? req.body.password_confirmation;
  assertPasswordsMatch(password, confirmPassword);

  const hashedToken = crypto.createHash('sha256').update(token).digest('hex');
  const user = await User.findOne({
    passwordResetToken: hashedToken,
    passwordResetExpires: { $gt: Date.now() },
  }).select('+passwordResetToken +passwordResetExpires');

  if (!user) throw badRequest('Reset token is invalid or has expired');

  user.password = password;
  user.passwordResetToken = undefined;
  user.passwordResetExpires = undefined;
  await user.save();

  const authToken = signToken(user);
  return sendSuccess(res, { token: authToken, user: publicUser(user) }, 'Password reset successfully');
});
