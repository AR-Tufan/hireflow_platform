import { env } from '../config/env.js';
import { tooManyRequests } from '../utils/apiError.js';

const buckets = new Map();
const MAX_BUCKETS = 5000;
const CLEANUP_THRESHOLD = 1000;

export function resetRateLimitStore() {
  buckets.clear();
}

/**
 * Resolve a client identity without trusting arbitrary X-Forwarded-For values.
 * `req.ip` honours `trust proxy` and can be spoofed when the app is exposed
 * directly; `req.socket.remoteAddress` is the actual TCP peer. Behind a trusted
 * reverse proxy, move to a shared store (Redis) and key on authenticated user
 * or a proxy-validated IP before horizontal scaling.
 */
function clientIdentity(req) {
  if (req.user?._id) return `user:${req.user._id.toString()}`;
  const peer = req.socket?.remoteAddress || 'unknown';
  return `ip:${peer.replace(/^::ffff:/, '')}`;
}

function sweepExpired(now) {
  for (const [key, bucket] of buckets) {
    if (bucket.expiresAt <= now) buckets.delete(key);
  }
  // Hard cap: evict oldest entries even if their window has not expired.
  while (buckets.size >= MAX_BUCKETS) {
    const oldest = buckets.keys().next().value;
    if (oldest === undefined) break;
    buckets.delete(oldest);
  }
}

/**
 * Fixed-window in-memory limiter (per server instance).
 *
 * PRODUCTION LIMITATION: this store is NOT shared across multiple Node
 * processes, containers or replicas, so effective limits multiply by instance
 * count. Redis (or another shared atomic counter store) is a production
 * requirement before horizontal scaling. Authenticated requests are keyed by
 * user ID so they remain consistent regardless of client IP churn.
 */
export function createRateLimiter({
  windowMs = env.rateLimitWindowMs,
  max = 20,
  prefix = 'general',
  message = 'Too many requests. Please try again later',
} = {}) {
  return (req, res, next) => {
    const key = `${prefix}:${clientIdentity(req)}`;
    const now = Date.now();

    if (buckets.size >= CLEANUP_THRESHOLD) sweepExpired(now);

    let bucket = buckets.get(key);
    if (!bucket || bucket.expiresAt <= now) {
      bucket = { count: 0, expiresAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, max - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.expiresAt / 1000)));

    if (bucket.count > max) {
      const retryAfter = Math.max(1, Math.ceil((bucket.expiresAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return next(tooManyRequests(message));
    }
    return next();
  };
}

export const paymentRateLimit = createRateLimiter({
  windowMs: env.rateLimitWindowMs,
  max: env.paymentRateLimitMax,
  prefix: 'payment',
  message: 'Too many payment requests. Please try again later',
});

export const paymentCallbackRateLimit = createRateLimiter({
  windowMs: env.rateLimitWindowMs,
  max: 60,
  prefix: 'payment-callback',
  message: 'Too many payment callback requests. Please try again later',
});

export const aiRateLimit = createRateLimiter({
  windowMs: env.rateLimitWindowMs,
  max: env.aiRateLimitMax,
  prefix: 'ai',
  message: 'Too many AI requests. Please try again later',
});
