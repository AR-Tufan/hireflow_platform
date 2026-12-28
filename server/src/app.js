import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import { env } from './config/env.js';
import { SSLCOMMERZ_SANDBOX_BASE_URL } from './config/sslcommerz.js';
import { notFoundHandler, errorHandler } from './middleware/error.js';
import apiRoutes from './routes/index.js';

const app = express();

app.set('trust proxy', 1);

export function createCorsOriginChecker(allowedOrigins = env.clientUrls) {
  const allowed = new Set(allowedOrigins);
  return (origin, callback) => {
    if (!origin || allowed.has(origin)) return callback(null, true);
    return callback(new Error(`Origin ${origin} is not allowed by CORS`));
  };
}

export function createCorsMiddleware({
  frontendOrigins = env.clientUrls,
  callbackOrigins = [SSLCOMMERZ_SANDBOX_BASE_URL],
} = {}) {
  const frontendCors = cors({
    origin: createCorsOriginChecker(frontendOrigins),
    credentials: true,
  });
  const callbackCors = cors({
    origin: createCorsOriginChecker(callbackOrigins),
    credentials: true,
  });

  return (req, res, next) => {
    if (/^\/api\/payments\/sslcommerz\/(success|fail|cancel|ipn)$/.test(req.path)) {
      return callbackCors(req, res, next);
    }
    return frontendCors(req, res, next);
  };
}

app.use(createCorsMiddleware());

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(cookieParser());

if (env.nodeEnv === 'development') app.use(morgan('dev'));

app.get('/', (req, res) => {
  res.json({
    success: true,
    name: 'HireFlow API',
    version: '1.0.0',
    docs: '/api/health',
  });
});

app.get('/api/health', (req, res) => {
  res.json({ success: true, status: 'ok', uptime: process.uptime() });
});

app.use('/api', apiRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
