import type { Server } from 'node:http';
import { app } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { prisma } from './config/prisma';
import { startJobs } from './jobs/scheduler';

const server: Server = app.listen(env.PORT, () => {
  logger.info(`Server listening on port ${env.PORT} (${env.NODE_ENV})`);
});

// Keep-alive above typical load balancer idle timeouts (60s) avoids resets on reused connections.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.requestTimeout = Math.max(env.REQUEST_TIMEOUT_MS, 30_000);

const stopJobs = env.JOBS_ENABLED ? startJobs() : () => undefined;

let shuttingDown = false;

/** Stops accepting connections, closes the database pool, then exits. Forced exit after 10 seconds. */
function shutdown(reason: string, exitCode = 0): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${reason}, shutting down`);
  stopJobs();
  setTimeout(() => process.exit(1), 10_000).unref();
  server.close((err) => {
    prisma
      .$disconnect()
      .catch((e: unknown) => logger.error({ err: e }, 'Error disconnecting Prisma'))
      .finally(() => process.exit(err ? 1 : exitCode));
  });
  server.closeIdleConnections();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// The process state is unknown after these, so attempt a graceful shutdown and always exit non-zero.
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'Unhandled promise rejection');
  shutdown('unhandledRejection', 1);
});
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception');
  shutdown('uncaughtException', 1);
});
