import dotenv from 'dotenv';

dotenv.config();

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  mongoUri: process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/hireflow',
  jwtSecret: process.env.JWT_SECRET || 'dev-only-secret-change-me',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  clientUrls: (process.env.CLIENT_URL || 'http://localhost:5173')
    .split(',')
    .map((url) => url.trim())
    .filter(Boolean),
  // Backend-only Gemini credentials. Never send these to the client.
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  geminiModel: (process.env.GEMINI_MODEL || '').trim() || 'gemini-3.5-flash-lite',
  // Public application origins used in gateway redirects and callbacks.
  frontendUrl: (process.env.FRONTEND_URL || process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, ''),
  backendUrl: (process.env.BACKEND_URL || `http://localhost:${Number(process.env.PORT) || 5000}`).replace(/\/$/, ''),
  // SSLCommerz credentials are backend-only; never expose them to the frontend.
  sslcommerzStoreId: (process.env.SSLCOMMERZ_STORE_ID || '').trim(),
  sslcommerzStorePassword: (process.env.SSLCOMMERZ_STORE_PASSWORD || '').trim(),
  sslcommerzIsLive: String(process.env.SSLCOMMERZ_IS_LIVE || 'false').toLowerCase() === 'true',
  // In-process rate limits (per server instance).
  rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
  paymentRateLimitMax: Number(process.env.PAYMENT_RATE_LIMIT_MAX) || 10,
  aiRateLimitMax: Number(process.env.AI_RATE_LIMIT_MAX) || 30,
  // Explicit opt-in required before any destructive seed/reset may run.
  allowDestructiveSeed: String(process.env.ALLOW_DESTRUCTIVE_SEED || '').toLowerCase() === 'true',
  // Exact database name confirmation required for destructive seeding against a
  // non-local MongoDB URI (staging/production protection).
  confirmDestructiveDb: String(process.env.CONFIRM_DESTRUCTIVE_DB || '').trim(),
};
