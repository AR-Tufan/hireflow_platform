import { env } from './env.js';

const numeric = (value, fallback, min = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= min ? parsed : fallback;
};

/**
 * Free-tier friendly AI configuration. All limits are conservative by default
 * so a busy employer dashboard never exhausts a shared Gemini API quota.
 */
export const aiConfig = {
  apiKey: env.geminiApiKey,
  // Configurable via GEMINI_MODEL; gemini.service.js also discovers a current
  // supported model if the configured one is retired by Google.
  model: env.geminiModel,
  timeoutMs: numeric(process.env.GEMINI_TIMEOUT_MS, 20000, 1000),
  maxCallsPerMinute: numeric(process.env.GEMINI_MAX_CALLS_PER_MINUTE, 8, 1),
  maxCallsPerDay: numeric(process.env.GEMINI_MAX_CALLS_PER_DAY, 100, 1),
  maxRetries: numeric(process.env.GEMINI_MAX_RETRIES, 1, 0),
  quotaCooldownMs: numeric(process.env.GEMINI_QUOTA_COOLDOWN_MS, 10 * 60 * 1000, 1000),
  maxCvChars: numeric(process.env.GEMINI_MAX_CV_CHARS, 18000, 1000),
};

export const AI_ANALYSIS_VERSION = 2;
