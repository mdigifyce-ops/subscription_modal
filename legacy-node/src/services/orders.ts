import { AppDataSource } from '../db/data-source';
import { Payment, Subscription } from '../db/entities';
import { logger } from '../logger';
import { sendPaymentReceipt } from './email';
import { createPaidOrder, findOrCreateCustomer } from './shopify';

/**
 * Creates the Shopify order for a captured payment, if it doesn't have one yet.
 * Safe to call again (the webhook and the daily job both use it for retries), and a per-payment
 * Postgres lock stops two callers from creating the same order at once.
 * Returns the order name, or null if another caller holds the lock or the order already exists.
 */
export async function fulfilPayment(paymentId: number): Promise<string | null> {
  const result = await AppDataSource.transaction(async (manager) => {
    const [{ locked }] = await manager.query('SELECT pg_try_advisory_xact_lock($1) AS locked', [paymentId]);
    if (!locked) return null;

    const payment = await manager.findOne(Payment, { where: { id: paymentId }, relations: { subscription: true } });
    if (!payment || payment.shopifyOrderId) return null;

    const sub = payment.subscription;
    if (!sub.shopifyCustomerId) {
      sub.shopifyCustomerId = await findOrCreateCustomer({ email: sub.email, name: sub.name, phone: sub.phone });
      await manager.update(Subscription, sub.id, { shopifyCustomerId: sub.shopifyCustomerId });
    }

    const order = await createPaidOrder({
      customerId: sub.shopifyCustomerId,
      email: sub.email,
      name: sub.name,
      phone: sub.phone,
      variantId: sub.shopifyVariantId,
      shippingAddress: sub.shippingAddress,
      amountPaise: payment.amountPaise,
      razorpayPaymentId: payment.razorpayPaymentId,
      razorpaySubscriptionId: sub.razorpaySubscriptionId
    });

    await manager.update(Payment, payment.id, { shopifyOrderId: order.id, shopifyOrderName: order.name });
    logger.info({ paymentId: payment.razorpayPaymentId, order: order.name }, 'Created Shopify order');
    return { order, payment, sub };
  });

  if (!result) return null;
  await sendPaymentReceipt(result.sub.email, result.sub.name, result.payment.amountPaise, result.order.name);
  return result.order.name;
}
