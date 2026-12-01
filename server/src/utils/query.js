import { badRequest } from './apiError.js';

const MAX_LIMIT = 100;

export function getPagination(query) {
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 10, 1), MAX_LIMIT);
  return { page, limit, skip: (page - 1) * limit };
}

export function buildMeta(total, page, limit) {
  return {
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
    hasNextPage: page * limit < total,
    hasPrevPage: page > 1,
  };
}

export function parseBoolean(value, fieldName) {
  if (value === undefined || value === null || value === '') return undefined;
  if (value === true || value === 'true' || value === '1') return true;
  if (value === false || value === 'false' || value === '0') return false;
  throw badRequest(`Invalid boolean value for ${fieldName}`);
}

export function parseCsv(value) {
  if (!value) return [];
  return String(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function parseObjectId(value, fieldName = 'id') {
  if (!/^[0-9a-fA-F]{24}$/.test(String(value))) {
    throw badRequest(`Invalid ${fieldName}`);
  }
  return String(value);
}
