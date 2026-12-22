import Redis from 'ioredis';
import { config } from '../config';

export const SMS_QUEUE_KEY = 'rvt:sms:dispatch';
export const RED_ALERT_CHANNEL = 'rvt:triage:red';

let lastErrorLoggedAt = 0;

function logRedisError(scope: string, error: unknown): void {
  const now = Date.now();
  // Avoid flooding the console when Redis is down for a long period.
  if (now - lastErrorLoggedAt < 30_000) return;
  lastErrorLoggedAt = now;
  console.error(`[redis:${scope}]`, error instanceof Error ? error.message : error);
}

export const redis = new Redis(config.redisUrl, {
  lazyConnect: true,
  connectTimeout: 4000,
  maxRetriesPerRequest: 2,
  enableReadyCheck: true,
  retryStrategy: (attempt) => {
    if (process.env.VERCEL && attempt > 2) return null;
    return Math.min(attempt * 250, 3000);
  },
});

redis.on('error', (error) => logRedisError('client', error));

// Process-local fallback so idempotency still works if Redis is unavailable.
const localLocks = new Map<string, number>();

function sweepLocalLocks(): void {
  const now = Date.now();
  for (const [key, expiresAt] of localLocks) {
    if (expiresAt <= now) localLocks.delete(key);
  }
}

let connectInFlight: Promise<boolean> | null = null;

export async function connectRedis(): Promise<boolean> {
  if (connectInFlight) return connectInFlight;
  connectInFlight = (async () => {
    try {
      if (redis.status === 'wait') {
        await redis.connect();
      }
      await redis.ping();
      return true;
    } catch (error) {
      logRedisError('connect', error);
      return false;
    } finally {
      connectInFlight = null;
    }
  })();
  return connectInFlight;
}

export function isRedisReady(): boolean {
  return redis.status === 'ready';
}

/**
 * Best-effort distributed lock used for encounter idempotency. Returns true when
 * the caller acquired the lock (or when Redis is unavailable and the local
 * fallback lock was acquired). PostgreSQL uniqueness remains the source of truth.
 */
export async function acquireLock(key: string, ttlSeconds: number): Promise<boolean> {
  const localKey = `lock:${key}`;
  sweepLocalLocks();

  if (localLocks.has(localKey)) return false;

  if (!isRedisReady()) await connectRedis();
  if (!isRedisReady()) {
    localLocks.set(localKey, Date.now() + ttlSeconds * 1000);
    return true;
  }

  try {
    const result = await redis.set(`rvt:${localKey}`, '1', 'EX', ttlSeconds, 'NX');
    return result === 'OK';
  } catch (error) {
    logRedisError('lock', error);
    localLocks.set(localKey, Date.now() + ttlSeconds * 1000);
    return true;
  }
}

export async function releaseLock(key: string): Promise<void> {
  const localKey = `lock:${key}`;
  localLocks.delete(localKey);
  if (!isRedisReady()) return;
  try {
    await redis.del(`rvt:${localKey}`);
  } catch (error) {
    logRedisError('unlock', error);
  }
}

export async function enqueueSmsDispatch(smsLogId: string): Promise<void> {
  if (!isRedisReady()) await connectRedis();
  if (!isRedisReady()) return;
  try {
    await redis.lpush(SMS_QUEUE_KEY, smsLogId);
  } catch (error) {
    logRedisError('sms-queue', error);
  }
}

export async function publishRedAlert(payload: unknown): Promise<boolean> {
  if (!isRedisReady()) await connectRedis();
  if (!isRedisReady()) return false;
  try {
    const receivers = await redis.publish(RED_ALERT_CHANNEL, JSON.stringify(payload));
    return receivers > 0;
  } catch (error) {
    logRedisError('publish', error);
    return false;
  }
}

export function createSubscriber(): Redis {
  const subscriber = new Redis(config.redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: null,
    retryStrategy: (attempt) => Math.min(attempt * 500, 5000),
  });
  subscriber.on('error', (error) => logRedisError('subscriber', error));
  return subscriber;
}

export async function disconnectRedis(): Promise<void> {
  try {
    if (redis.status !== 'end') await redis.quit();
  } catch {
    redis.disconnect();
  }
}
