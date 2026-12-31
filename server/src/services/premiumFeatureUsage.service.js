import PremiumFeatureUsage from '../models/PremiumFeatureUsage.js';
import { ALL_FEATURES } from '../config/subscription.js';
import { safeErrorDetail } from '../utils/logSanitize.js';

const ALLOWED_METADATA_KEYS = new Set(['source', 'planSlug', 'creditsCharged', 'subscriptionStatus']);
const ROUTE_USAGE_WINDOW_MS = 60 * 60 * 1000;

/** Sanitize metadata to a small primitive allowlist; never persist CVs, documents or secrets. */
export function sanitizeUsageMetadata(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const output = {};
  for (const [key, value] of Object.entries(input).slice(0, 10)) {
    if (!ALLOWED_METADATA_KEYS.has(key)) continue;
    if (typeof value === 'number' && Number.isFinite(value)) {
      output[key] = value;
    } else if (typeof value === 'string' && value.length <= 80) {
      output[key] = value.trim();
    } else if (value === null || value === undefined) {
      continue;
    }
  }
  return output;
}

/**
 * Deterministic key for gated feature routes. Repeated middleware execution or
 * client retries within the same UTC hour are treated as one usage event.
 */
export function routeUsageEventKey({ user, featureKey, at = new Date() }) {
  const window = Math.floor(new Date(at).getTime() / ROUTE_USAGE_WINDOW_MS);
  return `route:${featureKey}:${String(user)}:${window}`;
}

/**
 * Deterministic key for credit-backed AI operations. Uses the existing credit
 * ledger referenceId so a retried request can never record a second event.
 */
export function operationUsageEventKey({ user, featureKey, referenceId }) {
  return `operation:${featureKey}:${String(user)}:${String(referenceId)}`;
}

/**
 * Record a real premium feature usage event. Idempotent on eventKey and
 * non-fatal: tracking failures must never affect the underlying feature.
 */
export async function recordPremiumFeatureUsage({
  user,
  role,
  featureKey,
  eventKey,
  metadata = {},
}) {
  if (!user || !eventKey || !ALL_FEATURES.includes(featureKey)) return null;
  if (role !== 'employer' && role !== 'seeker') return null;

  try {
    // Mongoose timestamps manage createdAt/updatedAt on insert; do not include
    // them in $setOnInsert (causes conflicting update operators).
    const result = await PremiumFeatureUsage.updateOne(
      { eventKey: String(eventKey) },
      {
        $setOnInsert: {
          user,
          userRole: role,
          featureKey,
          eventKey: String(eventKey),
          metadata: sanitizeUsageMetadata(metadata),
        },
      },
      { upsert: true }
    );
    // true only for a newly inserted event; false for an already-recorded event.
    return Number(result.upsertedCount || 0) === 1;
  } catch (err) {
    // Concurrent retries race on the unique eventKey index: one writer wins.
    if (err?.code === 11000) return false;
    console.error('[premium-usage] Failed to record feature usage (non-fatal):', safeErrorDetail(err));
    return false;
  }
}
