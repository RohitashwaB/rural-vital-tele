import http from 'node:http';
import app from './app';
import { config } from './app/config';
import { connectPrisma, disconnectPrisma } from './app/lib/prisma';
import {
  RED_ALERT_CHANNEL,
  connectRedis,
  createSubscriber,
  disconnectRedis,
} from './app/lib/redis';
import { wsManager, type TriageAlertPayload } from './app/lib/websocket';
import { startSmsWorker, stopSmsWorker } from './app/utils/smsGateway';

async function bootstrap(): Promise<void> {
  const server = http.createServer(app);

  wsManager.init(server);

  await connectPrisma();
  const redisAvailable = await connectRedis();

  const subscriber = createSubscriber();
  let subscribed = false;

  subscriber.on('message', (channel, message) => {
    if (channel !== RED_ALERT_CHANNEL) return;
    try {
      const alert = JSON.parse(message) as Omit<TriageAlertPayload, 'type' | 'emittedAt'>;
      if (!alert || typeof alert.facilityId !== 'string') return;
      wsManager.broadcastTriageAlert(alert.facilityId, alert);
    } catch (error) {
      console.error('[redis] failed to parse RED alert message', error);
    }
  });

  const ensureSubscription = async (): Promise<void> => {
    try {
      if (subscriber.status === 'wait') await subscriber.connect();
      if (!subscribed) {
        await subscriber.subscribe(RED_ALERT_CHANNEL);
        subscribed = true;
        console.log('[redis] subscribed to RED alert channel');
      }
    } catch (error) {
      subscribed = false;
      console.error('[redis] failed to subscribe to RED alerts', error);
    }
  };

  // ioredis reconnects automatically; re-subscribe whenever a connection is ready.
  subscriber.on('ready', () => {
    subscribed = false;
    void ensureSubscription();
  });

  await ensureSubscription();

  startSmsWorker();

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, () => resolve());
  });

  console.log(
    `[server] Rural Vital Tele gateway listening on port ${config.port} (${config.nodeEnv}); redis=${redisAvailable ? 'up' : 'unavailable'}`,
  );

  let shuttingDown = false;

  const shutdown = async (reason: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] shutting down (${reason})`);

    const forceExit = setTimeout(() => {
      console.error('[server] graceful shutdown timed out, forcing exit');
      process.exit(1);
    }, 15_000);
    forceExit.unref();

    try {
      await stopSmsWorker();
      if (subscriber.status !== 'end') {
        await subscriber.quit().catch(() => subscriber.disconnect());
      }
      await wsManager.close();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    } catch (error) {
      console.error('[server] error during shutdown', error);
    } finally {
      await disconnectRedis().catch(() => undefined);
      await disconnectPrisma().catch(() => undefined);
      clearTimeout(forceExit);
      process.exit(0);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  process.on('unhandledRejection', (reason) => {
    console.error('[process] unhandled rejection', reason);
  });

  process.on('uncaughtException', (error) => {
    console.error('[process] uncaught exception', error);
    void shutdown('uncaughtException');
  });
}

bootstrap().catch((error) => {
  console.error('[server] failed to start', error);
  process.exit(1);
});
