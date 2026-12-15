import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../config/env';
import { logger } from '../logger';
import { createOrder, verifyOrderSignature } from '../services/razorpay';

// One-time payments with Razorpay Standard Checkout (the subscription flow lives in create.ts).

const createOrderSchema = z.object({
  amount: z.coerce
    .number()
    .int('must be a whole number of paise')
    .min(100, 'must be at least 100 paise (₹1)')
    .max(50_000_000, 'must be at most 50,000,000 paise (₹5,00,000)'),
  currency: z.literal('INR').default('INR')
});

const verifySchema = z.object({
  razorpay_order_id: z.string().trim().min(1),
  razorpay_payment_id: z.string().trim().min(1),
  razorpay_signature: z.string().trim().min(1)
});

function razorpayStatus(error: unknown): number | undefined {
  return (error as { statusCode?: number } | null)?.statusCode;
}

export const paymentsRouter = Router();

paymentsRouter.post(
  '/create-order',
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false }),
  async (req, res) => {
    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid request', fields: z.flattenError(parsed.error).fieldErrors });
      return;
    }
    const { amount, currency } = parsed.data;
    const receipt = `rcpt_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

    try {
      const order = await createOrder(amount, currency, receipt);
      logger.info({ orderId: order.id, amount }, 'Created Razorpay order');
      // key_id is public and needed by the checkout modal; the key secret never leaves the server.
      res.status(201).json({
        order_id: order.id,
        amount: order.amount,
        currency: order.currency,
        key_id: env.RAZORPAY_KEY_ID
      });
    } catch (error) {
      if (razorpayStatus(error) === 401) {
        logger.error('Razorpay rejected the API keys: check RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET');
        res.status(401).json({ error: 'Payment provider authentication failed' });
        return;
      }
      logger.error({ err: error }, 'Razorpay order creation failed');
      res.status(500).json({ error: 'Could not create the order' });
    }
  }
);

paymentsRouter.post('/verify-payment', async (req, res) => {
  const parsed = verifySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: 'razorpay_order_id, razorpay_payment_id and razorpay_signature are required' });
    return;
  }
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = parsed.data;

  if (!verifyOrderSignature(razorpay_order_id, razorpay_payment_id, razorpay_signature)) {
    logger.warn({ orderId: razorpay_order_id, paymentId: razorpay_payment_id }, 'Payment signature mismatch');
    res.status(400).json({ success: false, error: 'Payment verification failed' });
    return;
  }

  logger.info({ orderId: razorpay_order_id, paymentId: razorpay_payment_id }, 'Payment verified');
  res.json({ success: true, order_id: razorpay_order_id, payment_id: razorpay_payment_id });
});
