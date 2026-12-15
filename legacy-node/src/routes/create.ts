import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../config/env';
import { subscriptions } from '../db/data-source';
import { logger } from '../logger';
import { createSubscription, fetchPlan } from '../services/razorpay';
import { getVariant, toVariantGid } from '../services/shopify';

/** Accepts 98765 43210, 09876543210, +91 98765-43210, ... and returns +919876543210. */
function normaliseIndianPhone(raw: string): string {
  const digits = raw.replace(/[\s()-]/g, '');
  const local = digits.replace(/^(\+91|91|0)(?=\d{10}$)/, '');
  return `+91${local}`;
}

const createSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().toLowerCase().pipe(z.email()),
  phone: z
    .string()
    .transform(normaliseIndianPhone)
    .refine((phone) => /^\+91[6-9]\d{9}$/.test(phone), 'must be a 10-digit Indian mobile number'),
  planId: z.string().trim().regex(/^plan_[A-Za-z0-9]+$/, 'must be a Razorpay plan id (plan_...)'),
  shopifyVariantId: z
    .string()
    .trim()
    .regex(/^(gid:\/\/shopify\/ProductVariant\/)?\d+$/, 'must be a Shopify variant id'),
  shippingAddress: z.object({
    address1: z.string().trim().min(3).max(200),
    address2: z.string().trim().max(200).optional(),
    city: z.string().trim().min(2).max(100),
    provinceCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2,3}$/, 'must be the state code, e.g. MH or KA'),
    zip: z.string().trim().regex(/^\d{6}$/, 'must be a 6-digit PIN code'),
    countryCode: z.literal('IN').default('IN')
  })
});

function isRazorpayNotFound(error: unknown): boolean {
  const status = (error as { statusCode?: number } | null)?.statusCode;
  return status === 400 || status === 404;
}

export const createRouter = Router();

createRouter.post(
  '/subscriptions',
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false }),
  async (req, res) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid request', fields: z.flattenError(parsed.error).fieldErrors });
      return;
    }
    const input = parsed.data;

    const [plan, variant] = await Promise.all([
      fetchPlan(input.planId).catch((error: unknown) => {
        if (isRazorpayNotFound(error)) return null;
        throw error;
      }),
      getVariant(input.shopifyVariantId)
    ]);

    if (!plan) {
      res.status(400).json({ error: 'Unknown plan' });
      return;
    }
    if (!variant || !variant.availableForSale) {
      res.status(400).json({ error: 'This product is not available' });
      return;
    }
    // The client picks both ids, so make sure the plan charges exactly the product's price.
    const variantPaise = Math.round(Number(variant.price) * 100);
    if (plan.item.currency !== 'INR' || Number(plan.item.amount) !== variantPaise) {
      logger.warn({ planId: input.planId, variantId: variant.id }, 'Plan amount does not match variant price');
      res.status(400).json({ error: 'This plan does not match the selected product' });
      return;
    }

    const rzSubscription = await createSubscription(input.planId, {
      email: input.email,
      shopify_variant_id: variant.id
    });

    const saved = await subscriptions().save({
      razorpaySubscriptionId: rzSubscription.id,
      planId: input.planId,
      shopifyVariantId: toVariantGid(input.shopifyVariantId),
      name: input.name,
      email: input.email,
      phone: input.phone,
      shippingAddress: input.shippingAddress,
      status: rzSubscription.status
    });
    logger.info({ id: saved.id, razorpaySubscriptionId: rzSubscription.id }, 'Created subscription');

    // `checkout` can be passed straight to `new Razorpay(options).open()` on the storefront.
    res.status(201).json({
      subscriptionId: rzSubscription.id,
      shortUrl: rzSubscription.short_url,
      checkout: {
        key: env.RAZORPAY_KEY_ID,
        subscription_id: rzSubscription.id,
        name: variant.productTitle,
        description: variant.title === 'Default Title' ? variant.productTitle : variant.title,
        callback_url: `${env.APP_URL}/api/subscriptions/callback`,
        prefill: { name: input.name, email: input.email, contact: input.phone }
      }
    });
  }
);
