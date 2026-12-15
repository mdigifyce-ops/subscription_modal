import pino from 'pino';
import { env } from './config/env';

export const logger = pino({
  level: env.isProduction ? 'info' : 'debug',
  redact: ['req.headers.authorization', '*.password', '*.SMTP_PASS']
});
