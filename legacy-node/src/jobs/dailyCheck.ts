import cron from 'node-cron';
import { In, IsNull, Not } from 'typeorm';
import { payments, subscriptions } from '../db/data-source';
import { FINAL_STATUSES } from '../db/entities';
import { logger } from '../logger';
import { sendAdminAlert } from '../services/email';
import { fulfilPayment } from '../services/orders';
import { fetchSubscription, fromUnix, listPaidInvoices } from '../services/razorpay';

export interface DailyCheckSummary {
  checked: number;
  statusChanges: number;
  missedPayments: number;
  ordersCreated: number;
  errors: string[];
  needsAttention: string[];
}

/**
 * Catches anything the webhooks missed:
 * 1. syncs every open subscription's status and next charge date from Razorpay,
 * 2. records paid charges that never reached us as a webhook,
 * 3. creates Shopify orders for paid charges that still have none.
 */
export async function runDailyCheck(): Promise<DailyCheckSummary> {
  const summary: DailyCheckSummary = {
    checked: 0,
    statusChanges: 0,
    missedPayments: 0,
    ordersCreated: 0,
    errors: [],
    needsAttention: []
  };

  const open = await subscriptions().find({ where: { status: Not(In(FINAL_STATUSES)) } });

  for (const sub of open) {
    try {
      const rz = await fetchSubscription(sub.razorpaySubscriptionId);
      summary.checked++;

      if (rz.status !== sub.status) summary.statusChanges++;
      await subscriptions().update(sub.id, { status: rz.status, nextChargeAt: fromUnix(rz.charge_at) });

      if (rz.status === 'pending' || rz.status === 'halted') {
        summary.needsAttention.push(`${sub.email}: ${sub.razorpaySubscriptionId} is ${rz.status}`);
      }

      const recorded = await payments().countBy({ subscriptionId: sub.id });
      if (rz.paid_count > recorded) {
        for (const invoice of await listPaidInvoices(sub.razorpaySubscriptionId)) {
          const result = await payments()
            .createQueryBuilder()
            .insert()
            .values({
              subscriptionId: sub.id,
              razorpayPaymentId: invoice.payment_id!,
              amountPaise: Number(invoice.amount_paid ?? invoice.amount ?? 0),
              status: 'captured',
              paidAt: fromUnix(invoice.paid_at)
            })
            .orIgnore()
            .execute();
          summary.missedPayments += result.identifiers.filter(Boolean).length;
        }
      }
    } catch (error) {
      logger.error({ err: error, razorpaySubscriptionId: sub.razorpaySubscriptionId }, 'Daily sync failed');
      summary.errors.push(`Sync ${sub.razorpaySubscriptionId}: ${(error as Error).message ?? error}`);
    }
  }

  const unfulfilled = await payments().find({ where: { shopifyOrderId: IsNull(), status: 'captured' } });
  for (const payment of unfulfilled) {
    try {
      if (await fulfilPayment(payment.id)) summary.ordersCreated++;
    } catch (error) {
      logger.error({ err: error, paymentId: payment.razorpayPaymentId }, 'Could not create Shopify order');
      summary.errors.push(`Order for ${payment.razorpayPaymentId}: ${(error as Error).message ?? error}`);
    }
  }

  logger.info(summary, 'Daily check finished');

  if (summary.errors.length || summary.needsAttention.length || summary.missedPayments) {
    await sendAdminAlert(
      'Daily check',
      [
        `Checked ${summary.checked} subscriptions, ${summary.statusChanges} status changes.`,
        `Recovered ${summary.missedPayments} missed payments, created ${summary.ordersCreated} orders.`,
        summary.needsAttention.length ? `\nPayment problems:\n${summary.needsAttention.join('\n')}` : '',
        summary.errors.length ? `\nErrors:\n${summary.errors.join('\n')}` : ''
      ].join('\n')
    );
  }

  return summary;
}

/** Runs the check every day at 09:00 India time. */
export function scheduleDailyCheck() {
  return cron.schedule(
    '0 9 * * *',
    () => {
      runDailyCheck().catch((error: unknown) => logger.error({ err: error }, 'Daily check crashed'));
    },
    { timezone: 'Asia/Kolkata' }
  );
}
