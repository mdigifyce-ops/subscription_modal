import crypto from 'node:crypto';
import express, { Router } from 'express';
import { payments, subscriptions, webhookEvents } from '../db/data-source';
import { logger } from '../logger';
import {
  sendAdminAlert,
  sendPaymentProblem,
  sendSubscriptionCancelled,
  sendSubscriptionStarted
} from '../services/email';
import { fulfilPayment } from '../services/orders';
import { fromUnix, verifyWebhookSignature } from '../services/razorpay';

interface RazorpayWebhook {
  event: string;
  payload: {
    subscription?: {
      entity: { id: string; status: string; charge_at?: number | null; customer_id?: string | null };
    };
    payment?: { entity: { id: string; amount: number; status: string; created_at: number } };
  };
}

function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; driverError?: { code?: string } } | null;
  return e?.code === '23505' || e?.driverError?.code === '23505';
}

async function handleEvent(event: RazorpayWebhook): Promise<void> {
  const rzSub = event.payload.subscription?.entity;
  if (!rzSub) {
    logger.debug({ event: event.event }, 'Ignoring webhook without a subscription');
    return;
  }

  const sub = await subscriptions().findOneBy({ razorpaySubscriptionId: rzSub.id });
  if (!sub) {
    logger.warn({ event: event.event, razorpaySubscriptionId: rzSub.id }, 'Webhook for an unknown subscription');
    return;
  }

  const previousStatus = sub.status;
  await subscriptions().update(sub.id, {
    status: rzSub.status,
    nextChargeAt: fromUnix(rzSub.charge_at),
    razorpayCustomerId: rzSub.customer_id ?? sub.razorpayCustomerId ?? null
  });
  const statusChanged = previousStatus !== rzSub.status;

  switch (event.event) {
    case 'subscription.activated':
      if (statusChanged) await sendSubscriptionStarted(sub.email, sub.name);
      break;

    case 'subscription.charged': {
      const rzPayment = event.payload.payment?.entity;
      if (!rzPayment) throw new Error('subscription.charged webhook has no payment');

      await payments()
        .createQueryBuilder()
        .insert()
        .values({
          subscriptionId: sub.id,
          razorpayPaymentId: rzPayment.id,
          amountPaise: rzPayment.amount,
          status: rzPayment.status,
          paidAt: fromUnix(rzPayment.created_at)
        })
        .orIgnore()
        .execute();

      const payment = await payments().findOneByOrFail({ razorpayPaymentId: rzPayment.id });
      await fulfilPayment(payment.id);
      break;
    }

    case 'subscription.pending':
    case 'subscription.halted':
      if (statusChanged) {
        await sendPaymentProblem(sub.email, sub.name);
        await sendAdminAlert(
          `Subscription ${rzSub.status}`,
          `Subscription ${sub.razorpaySubscriptionId} (${sub.email}) is now ${rzSub.status}.`
        );
      }
      break;

    case 'subscription.cancelled':
      if (statusChanged) await sendSubscriptionCancelled(sub.email, sub.name);
      break;
  }
}

export const webhooksRouter = Router();

// Raw body: the signature is computed over the exact bytes Razorpay sent.
webhooksRouter.post('/razorpay', express.raw({ type: 'application/json', limit: '1mb' }), async (req, res) => {
  const signature = req.header('x-razorpay-signature');
  const rawBody: unknown = req.body;

  if (!Buffer.isBuffer(rawBody) || !signature || !verifyWebhookSignature(rawBody, signature)) {
    logger.warn('Rejected Razorpay webhook with a missing or invalid signature');
    res.status(400).json({ error: 'Invalid signature' });
    return;
  }

  const event = JSON.parse(rawBody.toString('utf8')) as RazorpayWebhook;
  const eventId = req.header('x-razorpay-event-id') ?? crypto.createHash('sha256').update(rawBody).digest('hex');

  try {
    await webhookEvents().insert({ eventId, event: event.event });
  } catch (error) {
    if (isUniqueViolation(error)) {
      res.json({ status: 'duplicate' });
      return;
    }
    throw error;
  }

  try {
    await handleEvent(event);
  } catch (error) {
    // Forget the event so Razorpay's retry gets processed instead of skipped as a duplicate.
    await webhookEvents().delete({ eventId });
    logger.error({ err: error, event: event.event, eventId }, 'Failed to process Razorpay webhook');
    res.status(500).json({ error: 'Processing failed' });
    return;
  }

  res.json({ status: 'ok' });
});
