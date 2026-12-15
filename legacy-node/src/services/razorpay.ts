import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import { env } from '../config/env';

export const razorpay = new Razorpay({
  key_id: env.RAZORPAY_KEY_ID,
  key_secret: env.RAZORPAY_KEY_SECRET
});

function hmacHex(secret: string, payload: string | Buffer): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

function safeEqual(expected: string, received: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(received, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Checks the signature Razorpay Checkout sends to the callback after a subscription is authorized. */
export function verifyCheckoutSignature(paymentId: string, subscriptionId: string, signature: string): boolean {
  return safeEqual(hmacHex(env.RAZORPAY_KEY_SECRET, `${paymentId}|${subscriptionId}`), signature);
}

/** Checks the signature Standard Checkout returns after a one-time order is paid. */
export function verifyOrderSignature(orderId: string, paymentId: string, signature: string): boolean {
  return safeEqual(hmacHex(env.RAZORPAY_KEY_SECRET, `${orderId}|${paymentId}`), signature);
}

/** Creates a one-time order for Standard Checkout. `amountPaise` must be at least 100. */
export async function createOrder(amountPaise: number, currency: string, receipt: string) {
  return razorpay.orders.create({ amount: amountPaise, currency, receipt });
}

/** Checks the X-Razorpay-Signature header against the exact raw request body. */
export function verifyWebhookSignature(rawBody: Buffer, signature: string): boolean {
  return safeEqual(hmacHex(env.RAZORPAY_WEBHOOK_SECRET, rawBody), signature);
}

export async function fetchPlan(planId: string) {
  return razorpay.plans.fetch(planId);
}

export async function createSubscription(planId: string, notes: Record<string, string>) {
  return razorpay.subscriptions.create({
    plan_id: planId,
    total_count: env.SUBSCRIPTION_TOTAL_COUNT,
    customer_notify: 1,
    notes
  });
}

export async function fetchSubscription(subscriptionId: string) {
  return razorpay.subscriptions.fetch(subscriptionId);
}

export async function cancelSubscription(subscriptionId: string, atCycleEnd: boolean) {
  return razorpay.subscriptions.cancel(subscriptionId, atCycleEnd);
}

/** Paid invoices of a subscription: one per successful charge, each with its payment id. */
export async function listPaidInvoices(subscriptionId: string) {
  const result = await razorpay.invoices.all({ subscription_id: subscriptionId, count: 100 });
  return result.items.filter((invoice) => invoice.status === 'paid' && invoice.payment_id);
}

/** Razorpay sends Unix seconds; null/0 means "not scheduled". */
export function fromUnix(seconds: number | null | undefined): Date | null {
  return seconds ? new Date(seconds * 1000) : null;
}
