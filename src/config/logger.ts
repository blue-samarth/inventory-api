import pino, { type DestinationStream, type Logger } from 'pino';
import { env } from './env';

const SECRET_KEYS = ['password', 'token'];

export const redactPaths = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  ...SECRET_KEYS.flatMap((k) => [k, `*.${k}`, `*.*.${k}`, `*.*.*.${k}`]),
];

export interface LoggerOptions {
  level: string;
  nodeEnv: string;
}

export function createLogger({ level, nodeEnv }: LoggerOptions, destination?: DestinationStream): Logger {
  const options = {
    level,
    redact: { paths: redactPaths, censor: '[REDACTED]' },
    // Pretty output is a development convenience only; everywhere else logs are JSON.
    ...(nodeEnv === 'development' && !destination
      ? { transport: { target: 'pino-pretty', options: { colorize: true } } }
      : {}),
  };
  return destination ? pino(options, destination) : pino(options);
}

export const logger = createLogger({ level: env.LOG_LEVEL, nodeEnv: env.NODE_ENV });
