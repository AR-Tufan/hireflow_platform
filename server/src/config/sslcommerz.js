import crypto from 'node:crypto';
import { ApiError } from '../utils/apiError.js';
import { env } from './env.js';

/**
 * Sandbox-only SSLCommerz configuration and signature helpers.
 *
 * Security rules enforced here:
 *  - The gateway base URL is a hardcoded sandbox constant; live mode is never
 *    permitted in Phase 3 even if SSLCOMMERZ_IS_LIVE=true is set in the environment.
 *  - Credentials stay on the server and are never placed in error messages,
 *    responses or logs. SSLCommerz requires store_passwd in validation query
 *    strings, so callers must never log request URLs or raw error messages.
 *  - Callback signature checks use timing-safe comparison over the signed
 *    fields listed in verify_key plus store_passwd = md5(storePassword) for
 *    verify_sign and store_passwd = sha256(storePassword) for verify_sign_sha2.
 */

export const SSLCOMMERZ_SANDBOX_BASE_URL = 'https://sandbox.sslcommerz.com';
export const SSLCOMMERZ_SANDBOX_HOST = 'sandbox.sslcommerz.com';

export const SSLCOMMERZ_ENDPOINTS = Object.freeze({
  initiate: '/gwprocess/v4/api.php',
  validate: '/validator/api/validationserverAPI.php',
  validateByTranId: '/validator/api/merchantTransIDvalidationAPI.php',
});

export const SSLCOMMERZ_PRODUCT_CATEGORY = 'subscription';
export const SSLCOMMERZ_MAX_TRAN_ID_LENGTH = 30;
export const SSLCOMMERZ_MAX_VAL_ID_LENGTH = 50;
export const SSLCOMMERZ_MAX_CALLBACK_URL_LENGTH = 255;
export const SSLCOMMERZ_TIMEOUT_MS = 10000;
export const SSLCOMMERZ_MIN_TIMEOUT_MS = 1000;
export const SSLCOMMERZ_MAX_TIMEOUT_MS = 30000;
export const SSLCOMMERZ_MAX_RESPONSE_CHARS = 100000;

const MAX_SIGNED_KEYS = 50;
const SAFE_ID_PATTERN = /^[A-Za-z0-9._-]+$/;
const MD5_HEX_PATTERN = /^[a-f0-9]{32}$/i;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/i;
const FORBIDDEN_SIGNATURE_KEYS = new Set([
  'verify_key',
  'verify_sign',
  'verify_sign_sha2',
  'store_passwd',
]);

/** Resolve bounded timeout without ever exposing configuration values. */
export function resolveSslcommerzTimeout(timeoutMs = env.sslcommerzTimeoutMs) {
  const value = Number(timeoutMs);
  if (!Number.isFinite(value) || value <= 0) return SSLCOMMERZ_TIMEOUT_MS;
  return Math.min(SSLCOMMERZ_MAX_TIMEOUT_MS, Math.max(SSLCOMMERZ_MIN_TIMEOUT_MS, Math.floor(value)));
}

/** Build a fixed sandbox URL; no environment value can redirect requests to live. */
export function buildSandboxUrl(endpointPath) {
  if (!Object.values(SSLCOMMERZ_ENDPOINTS).includes(endpointPath)) {
    throw new ApiError(500, 'Invalid payment gateway endpoint');
  }
  return `${SSLCOMMERZ_SANDBOX_BASE_URL}${endpointPath}`;
}

/**
 * Refuse live mode and missing credentials with safe, non-sensitive errors.
 * Returns the trimmed credential pair only for internal gateway calls.
 */
export function assertSandboxCredentials(config = env) {
  if (config.sslcommerzIsLive === true || String(config.sslcommerzIsLive).toLowerCase() === 'true') {
    throw new ApiError(503, 'Live SSLCommerz mode is disabled; sandbox mode is required');
  }
  const storeId = typeof config.sslcommerzStoreId === 'string' ? config.sslcommerzStoreId.trim() : '';
  const storePassword =
    typeof config.sslcommerzStorePassword === 'string' ? config.sslcommerzStorePassword.trim() : '';
  if (!storeId || !storePassword) {
    throw new ApiError(503, 'Payment gateway is not configured');
  }
  return { storeId, storePassword };
}

/** Generate a short, server-only, URL-safe transaction ID within SSLCommerz's 30-char limit. */
export function buildTransactionId({ now = new Date(), randomBytes = crypto.randomBytes } = {}) {
  const timestamp = Math.floor(now.getTime() / 1000).toString(36);
  const suffix = randomBytes(4).toString('hex');
  return `HF${timestamp}_${suffix}`.slice(0, SSLCOMMERZ_MAX_TRAN_ID_LENGTH);
}

export function assertTransactionId(transactionId) {
  const value = typeof transactionId === 'string' ? transactionId.trim() : '';
  if (
    !value ||
    value.length > SSLCOMMERZ_MAX_TRAN_ID_LENGTH ||
    !SAFE_ID_PATTERN.test(value)
  ) {
    throw new ApiError(400, 'Invalid payment transaction ID');
  }
  return value;
}

export function assertValId(valId) {
  const value = typeof valId === 'string' ? valId.trim() : '';
  if (!value || value.length > SSLCOMMERZ_MAX_VAL_ID_LENGTH || !SAFE_ID_PATTERN.test(value)) {
    throw new ApiError(400, 'Invalid payment validation ID');
  }
  return value;
}

/** Validate a public redirect/callback host and reject embedded credentials. */
export function assertSafeGatewayUrl(value, label = 'Gateway URL') {
  if (typeof value !== 'string' || !value || value.length > 2048) {
    throw new ApiError(503, 'Payment gateway returned an invalid URL');
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new ApiError(503, 'Payment gateway returned an invalid URL');
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    parsed.hostname !== SSLCOMMERZ_SANDBOX_HOST
  ) {
    throw new ApiError(503, 'Payment gateway returned an invalid URL');
  }
  return value;
}

/** Resolve the public backend origin used to build SSLCommerz callback URLs. */
export function resolveBackendOrigin(backendUrl = env.backendUrl, nodeEnv = env.nodeEnv) {
  if (typeof backendUrl !== 'string' || !backendUrl.trim()) {
    throw new ApiError(503, 'Payment callback URL is not configured');
  }
  let parsed;
  try {
    parsed = new URL(backendUrl.trim());
  } catch {
    throw new ApiError(503, 'Payment callback URL is not configured');
  }
  const isLocalHost = ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname);
  const allowsHttp = isLocalHost && nodeEnv !== 'production';
  if (
    !['http:', 'https:'].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    (parsed.protocol === 'http:' && !allowsHttp)
  ) {
    throw new ApiError(503, 'Payment callback URL is not configured');
  }
  return parsed.origin;
}

/** Build the four SSLCommerz callback URLs from the configured backend origin. */
export function buildCallbackUrls(backendUrl = env.backendUrl, nodeEnv = env.nodeEnv) {
  const origin = resolveBackendOrigin(backendUrl, nodeEnv);
  const urls = {
    successUrl: `${origin}/api/payments/sslcommerz/success`,
    failUrl: `${origin}/api/payments/sslcommerz/fail`,
    cancelUrl: `${origin}/api/payments/sslcommerz/cancel`,
    ipnUrl: `${origin}/api/payments/sslcommerz/ipn`,
  };
  for (const value of Object.values(urls)) {
    if (value.length > SSLCOMMERZ_MAX_CALLBACK_URL_LENGTH) {
      throw new ApiError(503, 'Payment callback URL is not configured');
    }
  }
  return urls;
}

function timingSafeHexEqual(expectedHex, provided, pattern) {
  if (typeof provided !== 'string' || !pattern.test(provided.trim())) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const actual = Buffer.from(provided.trim(), 'hex');
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

/**
 * Verify SSLCommerz's IPN/redirect signature.
 *
 * Algorithm (official v4 SDKs): gather the POST fields listed in verify_key,
 * add store_passwd = md5(storePassword) for MD5 signing or
 * store_passwd = sha256(storePassword) for SHA-256 signing, sort keys ascending,
 * join as "key=value&...", then hash with the matching algorithm and compare
 * using a timing-safe comparison.
 *
 * Returns false on any malformed input; never throws or leaks credentials.
 */
export function verifyIpnSignature(payload, storePassword) {
  if (!payload || typeof payload !== 'object' || typeof storePassword !== 'string' || !storePassword) {
    return false;
  }
  const verifyKey = typeof payload.verify_key === 'string' ? payload.verify_key.trim() : '';
  const md5Sign = typeof payload.verify_sign === 'string' ? payload.verify_sign.trim() : '';
  const sha2Sign = typeof payload.verify_sign_sha2 === 'string' ? payload.verify_sign_sha2.trim() : '';
  if (!verifyKey || (!md5Sign && !sha2Sign)) return false;

  const keys = [...new Set(verifyKey.split(',').map((key) => key.trim()).filter(Boolean))];
  if (
    !keys.length ||
    keys.length > MAX_SIGNED_KEYS ||
    keys.some((key) => FORBIDDEN_SIGNATURE_KEYS.has(key))
  ) {
    return false;
  }

  const signedParams = Object.create(null);
  for (const key of keys) {
    const value = payload[key];
    if (typeof value !== 'string') return false;
    signedParams[key] = value;
  }
  const sortedKeys = [...keys, 'store_passwd'].sort();
  const buildSignString = (passwordHash) =>
    sortedKeys
      .map((key) => `${key}=${key === 'store_passwd' ? passwordHash : signedParams[key]}`)
      .join('&');

  const md5PasswordHash = crypto.createHash('md5').update(storePassword, 'utf8').digest('hex');
  const sha256PasswordHash = crypto.createHash('sha256').update(storePassword, 'utf8').digest('hex');
  const md5Expected = crypto
    .createHash('md5')
    .update(buildSignString(md5PasswordHash), 'utf8')
    .digest('hex');
  const sha256Expected = crypto
    .createHash('sha256')
    .update(buildSignString(sha256PasswordHash), 'utf8')
    .digest('hex');

  // When both signature fields are supplied by the gateway, both must match;
  // a valid legacy MD5-only or SHA-256-only payload is still accepted.
  let matched = false;
  if (md5Sign) {
    const md5Valid = timingSafeHexEqual(md5Expected, md5Sign, MD5_HEX_PATTERN);
    if (!md5Valid) return false;
    matched = true;
  }
  if (sha2Sign) {
    const sha2Valid = timingSafeHexEqual(sha256Expected, sha2Sign, SHA256_HEX_PATTERN);
    if (!sha2Valid) return false;
    matched = true;
  }
  return matched;
}
