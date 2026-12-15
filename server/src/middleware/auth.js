import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import { env } from '../config/env.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { unauthorized, forbidden } from '../utils/apiError.js';

function extractToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  if (req.cookies?.token) return req.cookies.token;
  const queryToken = req.query?.token;
  return typeof queryToken === 'string' && queryToken ? queryToken : null;
}

async function resolveUserFromRequest(req) {
  const token = extractToken(req);
  if (!token) return null;

  let decoded;
  try {
    decoded = jwt.verify(token, env.jwtSecret);
  } catch {
    return null;
  }

  if (!decoded?.id) return null;

  const user = await User.findById(decoded.id).select('-password');
  if (!user || user.isActive === false) return null;
  return user;
}

export const protect = asyncHandler(async (req, res, next) => {
  const token = extractToken(req);
  if (!token) throw unauthorized('Please log in to access this resource');

  let decoded;
  try {
    decoded = jwt.verify(token, env.jwtSecret);
  } catch {
    throw unauthorized('Invalid or expired token');
  }

  if (!decoded.id) throw unauthorized('Invalid token payload');

  const user = await User.findById(decoded.id).select('-password');
  if (!user) throw unauthorized('User belonging to this token no longer exists');
  if (user.isActive === false) throw unauthorized('This account has been deactivated');

  req.user = user;
  next();
});

// Attaches req.user when a valid token is present, but never blocks anonymous access.
export const optionalProtect = asyncHandler(async (req, res, next) => {
  const user = await resolveUserFromRequest(req);
  if (user) req.user = user;
  next();
});

export const authorize = (...roles) => (req, res, next) => {
  if (!req.user) return next(unauthorized());
  if (!roles.includes(req.user.role)) {
    return next(forbidden(`Access denied for role: ${req.user.role}`));
  }
  next();
};

export function signToken(user) {
  return jwt.sign({ id: user._id, role: user.role }, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn,
  });
}

export function publicUser(user) {
  if (!user) return null;
  const obj = typeof user.toObject === 'function' ? user.toObject() : { ...user };
  delete obj.password;
  return obj;
}
