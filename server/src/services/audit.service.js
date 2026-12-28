import AuditLog from '../models/AuditLog.js';
import { getPagination, buildMeta } from '../utils/query.js';
import { safeErrorDetail } from '../utils/logSanitize.js';

/**
 * Explicit allowlist of detail fields that may enter audit logs. Any unknown
 * key is dropped, so secrets cannot leak through harmless-looking field names
 * such as "note", "description", "metadata" or "suspensionReason".
 */
const ALLOWED_AUDIT_KEYS = new Set([
  'abandonedCheckouts',
  'adminJustification',
  'amount',
  'balanceAfter',
  'changedFields',
  'currency',
  'endDate',
  'expired',
  'expiredAmount',
  'feature',
  'isActive',
  'paymentId',
  'periodIndex',
  'periodKey',
  'planId',
  'planSlug',
  'previousStatus',
  'price',
  'provider',
  'reason',
  'referenceId',
  'slug',
  'startDate',
  'status',
  'subscriptionId',
  'targetRole',
  'userId',
  'waivePayment',
]);

const ALLOWED_PLAN_FIELDS = new Set([
  'name', 'slug', 'targetRole', 'price', 'currency', 'billingCycle',
  'description', 'features', 'featureDetails', 'limits', 'aiCredits',
  'isActive', 'sortOrder',
]);

const ALLOWED_METADATA_KEYS = new Set([
  'amount', 'currency', 'status', 'provider', 'bankTxnId',
  'apiResponseCode', 'verificationMethod', 'paidAt',
]);
const SAFE_AUDIT_REASON_CODES = new Set(['admin_cancelled', 'user_cancelled', 'checkout_expired']);
// Only admin-only lifecycle actions may persist a bounded, scrubbed justification.
const ADMIN_JUSTIFICATION_ACTIONS = new Set(['subscription.admin_activated', 'subscription.suspended']);
const MAX_ADMIN_JUSTIFICATION_LENGTH = 300;

const FORBIDDEN_KEY = /pass(word)?|secret|token|credential|api[-_]?key|store[-_]?id|store[-_]?pass|cv[-_]?text|resume[-_]?text|authorization|cookie/i;

const SECRET_VALUE_PATTERNS = [
  /\b(sk|rk|AIza)[A-Za-z0-9_-]{12,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
  /\b(password|passwd|store[-_]?(?:id|pass)|api[-_]?key|token|secret)\s*[:=]\s*\S+/gi,
  /\b[A-Za-z0-9+/]{48,}={0,2}\b/g,
];

export function scrubSensitiveString(value) {
  let clean = String(value);
  for (const pattern of SECRET_VALUE_PATTERNS) {
    clean = clean.replace(pattern, '[REDACTED]');
  }
  return clean;
}

function sanitizePrimitive(value) {
  if (value === null || value === undefined) return undefined;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  if (value?._bsontype === 'ObjectId' || typeof value?.toHexString === 'function') {
    return String(value.toString());
  }
  // Buffers, Uint8Arrays and Mongoose documents must never be serialized into logs.
  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value) || typeof value?.toObject === 'function') {
    return undefined;
  }
  if (typeof value === 'string') return scrubSensitiveString(value).slice(0, 500);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  return undefined;
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object') return false;
  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value) || typeof value?.toObject === 'function') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Allowlisted, type-safe sanitization of audit details. */
export function sanitizeAuditDetails(input, depth = 0, { allowAdminJustification = false } = {}) {
  if (depth > 4) return undefined;
  const primitive = sanitizePrimitive(input);
  if (primitive !== undefined) return primitive;
  if (Array.isArray(input)) {
    return input
      .slice(0, 25)
      .map((item) => sanitizeAuditDetails(item, depth + 1, { allowAdminJustification }))
      .filter((item) => item !== undefined);
  }
  if (!isPlainObject(input)) return undefined;

  const output = {};
  for (const [key, value] of Object.entries(input).slice(0, 40)) {
    if (!ALLOWED_AUDIT_KEYS.has(key) || FORBIDDEN_KEY.test(key)) continue;
    if (key === 'changedFields') {
      if (Array.isArray(value)) {
        output.changedFields = value
          .slice(0, 25)
          .map((field) => String(field))
          .filter((field) => ALLOWED_PLAN_FIELDS.has(field));
      }
      continue;
    }
    if (key === 'reason') {
      const reason = typeof value === 'string' ? value.trim() : '';
      output.reason = SAFE_AUDIT_REASON_CODES.has(reason) ? reason : 'custom_reason_provided';
      continue;
    }
    if (key === 'adminJustification') {
      if (allowAdminJustification && typeof value === 'string') {
        const clean = scrubSensitiveString(value.trim()).slice(0, MAX_ADMIN_JUSTIFICATION_LENGTH);
        if (clean) output.adminJustification = clean;
      }
      continue;
    }
    const clean = sanitizeAuditDetails(value, depth + 1, { allowAdminJustification });
    if (clean !== undefined) output[key] = clean;
  }
  return output;
}

/** Enforced by Payment's pre-validate hook before any metadata is persisted. */
export function sanitizePaymentMetadata(input, depth = 0) {
  const primitive = sanitizePrimitive(input);
  if (primitive !== undefined || typeof input !== 'object') return {};
  if (Array.isArray(input)) return {};

  const output = {};
  for (const [key, value] of Object.entries(input).slice(0, 20)) {
    if (!ALLOWED_METADATA_KEYS.has(key) || FORBIDDEN_KEY.test(key)) continue;
    const clean = sanitizePrimitive(value);
    if (clean !== undefined) output[key] = clean;
  }
  return output;
}

/** Audit failures must never invalidate an already-committed business operation. */
export async function recordAudit({ actor = null, action, targetType, targetId = null, details = {} }) {
  try {
    return await AuditLog.create({
      actor: actor || null,
      action,
      targetType,
      targetId: targetId || null,
      details: sanitizeAuditDetails(details, 0, {
        allowAdminJustification: ADMIN_JUSTIFICATION_ACTIONS.has(action),
      }) || {},
    });
  } catch (err) {
    console.error('[audit] Failed to record audit entry (non-fatal):', safeErrorDetail(err));
    return null;
  }
}

export async function listAuditLogs(query = {}) {
  const { page, limit, skip } = getPagination(query);
  const filter = {};
  if (query.actor) filter.actor = query.actor;
  if (query.action) filter.action = String(query.action).trim();
  if (query.targetType) filter.targetType = String(query.targetType).trim();
  if (query.targetId) filter.targetId = query.targetId;

  const [items, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    AuditLog.countDocuments(filter),
  ]);
  return { items, meta: buildMeta(total, page, limit) };
}
