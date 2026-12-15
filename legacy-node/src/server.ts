import 'reflect-metadata';
import path from 'node:path';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { AppDataSource } from './db/data-source';
import { scheduleDailyCheck } from './jobs/dailyCheck';
import { logger } from './logger';
import { adminRouter } from './routes/admin';
import { callbackRouter } from './routes/callback';
import { createRouter } from './routes/create';
import { paymentsRouter } from './routes/payments';
import { webhooksRouter } from './routes/webhooks';

const app = express();
app.disable('x-powered-by');
// Behind a reverse proxy (nginx, a PaaS) in production: trust its X-Forwarded-For for rate limiting.
if (env.isProduction) app.set('trust proxy', 1);

// Default helmet policy, plus what Razorpay Checkout needs: its script and its payment iframe.
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        'script-src': ["'self'", 'https://checkout.razorpay.com'],
        'frame-src': ["'self'", 'https://api.razorpay.com', 'https://checkout.razorpay.com'],
        'connect-src': ["'self'", 'https://*.razorpay.com'],
        'img-src': ["'self'", 'data:', 'https://*.razorpay.com']
      }
    }
  })
);

// Webhooks first: they need the raw body, before the JSON parser below consumes it.
app.use('/webhooks', webhooksRouter);

app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: false, limit: '100kb' }));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', database: AppDataSource.isInitialized });
});

// The storefront calls the create endpoint from the browser.
const storefrontOrigins = [new URL(env.STORE_URL).origin, `https://${env.SHOPIFY_STORE_DOMAIN}`];
app.use('/api', cors({ origin: storefrontOrigins }), createRouter, callbackRouter, paymentsRouter);

// Standard Checkout demo page: /checkout.html
app.use(express.static(path.join(__dirname, '..', 'public')));

app.use('/admin', adminRouter);

app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
  logger.error({ err: error, method: req.method, path: req.path }, 'Unhandled error');
  if (!res.headersSent) res.status(500).json({ error: 'Internal server error' });
});

async function startServer(): Promise<void> {
  await AppDataSource.initialize();
  logger.info('Database connected and migrations applied');

  const dailyCheck = scheduleDailyCheck();
  const server = app.listen(env.PORT, () => {
    logger.info(`Server is running on http://localhost:${env.PORT}`);
  });

  const shutdown = (signal: string) => {
    logger.info(`${signal} received, shutting down`);
    dailyCheck.stop();
    server.close(() => {
      AppDataSource.destroy().finally(() => process.exit(0));
    });
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((error: unknown) => {
  logger.error({ err: error }, 'Failed to start the server');
  process.exitCode = 1;
});
