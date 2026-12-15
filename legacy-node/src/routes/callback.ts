import { Router } from 'express';
import { env } from '../config/env';
import { subscriptions } from '../db/data-source';
import { logger } from '../logger';
import { verifyCheckoutSignature } from '../services/razorpay';

export const callbackRouter = Router();

/**
 * Razorpay Checkout posts here (form-encoded) after the customer authorizes the subscription.
 * This only confirms the redirect; payments and orders are handled by the webhook.
 */
callbackRouter.post('/subscriptions/callback', async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const paymentId = body.razorpay_payment_id;
  const subscriptionId = body.razorpay_subscription_id;
  const signature = body.razorpay_signature;

  const valid =
    typeof paymentId === 'string' &&
    typeof subscriptionId === 'string' &&
    typeof signature === 'string' &&
    verifyCheckoutSignature(paymentId, subscriptionId, signature);

  if (!valid) {
    logger.warn({ subscriptionId }, 'Checkout callback failed or had an invalid signature');
    res.redirect(303, `${env.STORE_URL}/?subscription=failed`);
    return;
  }

  await subscriptions().update({ razorpaySubscriptionId: subscriptionId, status: 'created' }, { status: 'authenticated' });
  res.redirect(303, `${env.STORE_URL}/?subscription=success`);
});
