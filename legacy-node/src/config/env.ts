import 'dotenv/config';
import { z } from 'zod';

// Treat `KEY=` (blank) the same as a missing key.
const blank = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const required = (message = 'is required') =>
  z.preprocess(blank, z.string({ error: message }).trim());
const optional = () => z.preprocess(blank, z.string().trim().optional());

const schema = z.object({
  NODE_ENV: z.preprocess(blank, z.enum(['development', 'production', 'test']).default('development')),
  PORT: z.preprocess(blank, z.coerce.number().int().positive().default(3000)),
  // Public URL of this server, used for the Razorpay checkout callback.
  APP_URL: z.preprocess(blank, z.url().optional()),

  RAZORPAY_KEY_ID: required(),
  RAZORPAY_KEY_SECRET: required(),
  RAZORPAY_WEBHOOK_SECRET: required(),
  // Number of billing cycles a new subscription runs for (Razorpay requires one).
  SUBSCRIPTION_TOTAL_COUNT: z.preprocess(blank, z.coerce.number().int().min(1).max(1000).default(12)),

  DATABASE_URL: required().refine((value) => {
    try {
      return new URL(value).password !== '';
    } catch {
      return false;
    }
  }, 'must be a postgres:// URL that includes the password, e.g. postgres://user:password@localhost:5432/db'),

  SHOPIFY_STORE_DOMAIN: required().refine(
    (value) => /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(value),
    'must look like your-store.myshopify.com'
  ),
  SHOPIFY_ADMIN_TOKEN: required(),
  SHOPIFY_API_VERSION: z.preprocess(blank, z.string().default('2025-10')),
  STORE_URL: z.preprocess(blank, z.url({ error: 'must be a full URL, e.g. https://your-store.com' })),

  // Email is optional: without SMTP settings, emails are written to the log instead.
  SMTP_HOST: optional(),
  SMTP_PORT: z.preprocess(blank, z.coerce.number().int().positive().default(587)),
  SMTP_USER: optional(),
  SMTP_PASS: optional(),
  EMAIL_FROM: optional(),
  ADMIN_EMAIL: z.preprocess(blank, z.email().optional()),

  ADMIN_PASSWORD: required().refine((value) => value.length >= 12, 'must be at least 12 characters')
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const problems = parsed.error.issues.map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`);
  console.error(`Invalid .env configuration:\n${problems.join('\n')}`);
  process.exit(1);
}

const data = parsed.data;

export const env = {
  ...data,
  APP_URL: (data.APP_URL ?? `http://localhost:${data.PORT}`).replace(/\/$/, ''),
  STORE_URL: data.STORE_URL.replace(/\/$/, ''),
  EMAIL_FROM: data.EMAIL_FROM ?? data.SMTP_USER,
  ADMIN_EMAIL: data.ADMIN_EMAIL ?? data.SMTP_USER,
  isProduction: data.NODE_ENV === 'production'
};
