import nodemailer from 'nodemailer';
import { env } from '../config/env';
import { logger } from '../logger';

const transport =
  env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS
    ? nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_PORT === 465,
        auth: { user: env.SMTP_USER, pass: env.SMTP_PASS }
      })
    : null;

if (!transport) {
  logger.warn('SMTP_HOST, SMTP_USER or SMTP_PASS is not set: emails will be logged, not sent');
}

/** Sends an email. Failures are logged and never thrown, so email trouble cannot break payments. */
async function send(to: string | undefined, subject: string, text: string): Promise<void> {
  if (!to) return;
  if (!transport) {
    logger.info({ to, subject, text }, 'Email (not sent: SMTP not configured)');
    return;
  }
  try {
    await transport.sendMail({ from: env.EMAIL_FROM, to, subject, text });
  } catch (error) {
    logger.error({ err: error, to, subject }, 'Failed to send email');
  }
}

const rupees = (paise: number) => `₹${(paise / 100).toFixed(2)}`;

export function sendSubscriptionStarted(to: string, name: string) {
  return send(
    to,
    'Your subscription is active',
    `Hi ${name},\n\nYour subscription is now active. ` +
      `We'll send an order confirmation each time a payment goes through.\n\n${env.STORE_URL}`
  );
}

export function sendPaymentReceipt(to: string, name: string, amountPaise: number, orderName: string) {
  return send(
    to,
    `Payment received: order ${orderName}`,
    `Hi ${name},\n\nWe received your subscription payment of ${rupees(amountPaise)} ` +
      `and created order ${orderName}. It will ship soon.\n\n${env.STORE_URL}`
  );
}

export function sendPaymentProblem(to: string, name: string) {
  return send(
    to,
    'Problem with your subscription payment',
    `Hi ${name},\n\nWe couldn't collect your latest subscription payment. ` +
      `Razorpay will retry it; please make sure your payment method is active and has funds.\n\n${env.STORE_URL}`
  );
}

export function sendSubscriptionCancelled(to: string, name: string) {
  return send(
    to,
    'Your subscription has been cancelled',
    `Hi ${name},\n\nYour subscription has been cancelled and you won't be charged again.\n\n${env.STORE_URL}`
  );
}

export function sendAdminAlert(subject: string, text: string) {
  return send(env.ADMIN_EMAIL, `[Subscriptions] ${subject}`, text);
}
