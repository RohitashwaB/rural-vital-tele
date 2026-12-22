import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './app/config';
import { prisma } from './app/lib/prisma';
import { connectRedis } from './app/lib/redis';
import { catchAsync } from './app/utils/catchAsync';
import { globalErrorHandler } from './app/middleware/globalErrorHandler';
import { notFound } from './app/middleware/notFound';
import { authRouter } from './app/module/auth/auth.route';
import { userRouter } from './app/module/user/user.route';
import { deviceRouter } from './app/module/device/device.route';
import { rulesetRouter } from './app/module/ruleset/ruleset.route';
import { patientRouter } from './app/module/patient/patient.route';
import { syncRouter } from './app/module/sync/sync.route';
import { referralRouter } from './app/module/referral/referral.route';
import { prescriptionRouter } from './app/module/prescription/prescription.route';
import { smsRouter } from './app/module/sms/sms.route';
import { jwks } from './app/module/device/device.controller';
import { wsManager } from './app/lib/websocket';

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);

if (config.isProduction && (config.corsOrigins.length === 0 || config.corsOrigins.includes('*'))) {
  throw new Error('CORS_ORIGINS must specify explicit origins (not "*") in production');
}

app.use(
  cors({
    origin: config.isProduction
      ? config.corsOrigins
      : config.corsOrigins.includes('*')
        ? true
        : config.corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Gateway-Secret'],
  }),
);

app.use(
  helmet({
    contentSecurityPolicy: config.isProduction ? undefined : false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  }),
);

// Room for JSON/base64 framing above the validated CBOR batch budget.
const jsonLimitBytes = Math.max(2 * 1024 * 1024, config.gateway.maxPayloadBytes * 2);
app.use(express.json({ limit: jsonLimitBytes }));
app.use(express.urlencoded({ extended: false, limit: jsonLimitBytes }));

app.get('/.well-known/jwks.json', jwks);
app.get('/api/v1/.well-known/jwks.json', jwks);

app.get(
  '/api/v1/healthz',
  catchAsync(async (_req, res) => {
    let databaseOk = false;
    try {
      await prisma.$queryRaw`SELECT 1`;
      databaseOk = true;
    } catch {
      databaseOk = false;
    }

    const redisOk = await connectRedis();
    const healthy = databaseOk;

    res.status(healthy ? 200 : 503).json({
      success: healthy,
      statusCode: healthy ? 200 : 503,
      message: healthy ? 'Service healthy' : 'Service degraded',
      data: {
        status: healthy ? (redisOk ? 'ok' : 'degraded') : 'unavailable',
        database: databaseOk ? 'up' : 'down',
        redis: redisOk ? 'up' : 'down',
        websocketClients: wsManager.connectionCount,
        memory: {
          rssMb: Number((process.memoryUsage().rss / 1024 / 1024).toFixed(1)),
          heapUsedMb: Number((process.memoryUsage().heapUsed / 1024 / 1024).toFixed(1)),
        },
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      },
      meta: null,
    });
  }),
);

app.use(
  '/api/v1',
  authRouter,
  userRouter,
  deviceRouter,
  rulesetRouter,
  patientRouter,
  syncRouter,
  referralRouter,
  prescriptionRouter,
  smsRouter,
);

app.get('/', (_req, res) => {
  res.status(200).json({
    success: true,
    statusCode: 200,
    message: 'Rural Vital Tele gateway',
    data: {
      name: 'Rural Vital Tele API',
      version: '1.0.0',
      apiBase: '/api/v1',
      jwks: '/.well-known/jwks.json',
      health: '/api/v1/healthz',
      websocket: '/ws?facilityId=<uuid>&token=<jwt>',
    },
    meta: null,
  });
});

app.use(notFound);
app.use(globalErrorHandler);

export default app;
