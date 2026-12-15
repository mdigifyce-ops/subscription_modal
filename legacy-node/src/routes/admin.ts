import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../config/env';
import { payments, subscriptions } from '../db/data-source';
import { FINAL_STATUSES } from '../db/entities';
import { runDailyCheck } from '../jobs/dailyCheck';
import { cancelSubscription, fromUnix } from '../services/razorpay';

const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest();
const adminPasswordHash = sha256(env.ADMIN_PASSWORD);

/** HTTP Basic auth: any username, the password must equal ADMIN_PASSWORD. */
function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const [scheme, encoded] = (req.header('authorization') ?? '').split(' ');
  if (scheme === 'Basic' && encoded) {
    const decoded = Buffer.from(encoded, 'base64').toString('utf8');
    const password = decoded.slice(decoded.indexOf(':') + 1);
    if (crypto.timingSafeEqual(sha256(password), adminPasswordHash)) {
      next();
      return;
    }
  }
  res.set('WWW-Authenticate', 'Basic realm="Subscriptions admin", charset="UTF-8"').status(401).send('Login required');
}

/** Browsers resend Basic auth on cross-site form posts, so POSTs must come from this site. */
function sameOriginPosts(req: Request, res: Response, next: NextFunction): void {
  if (req.method !== 'POST') {
    next();
    return;
  }
  const source = req.header('origin') ?? req.header('referer');
  try {
    if (source && new URL(source).host === req.get('host')) {
      next();
      return;
    }
  } catch {
    // Malformed header: fall through to the rejection.
  }
  res.status(403).send('Cross-site request blocked');
}

const escapeHtml = (value: unknown) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const formatDate = (date: Date | null | undefined) =>
  date ? date.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '—';

function page(title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body { font: 14px/1.5 system-ui, sans-serif; margin: 2rem; color: #1a1a1a; }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; padding: .5rem; border-bottom: 1px solid #e5e5e5; vertical-align: top; }
  th { font-weight: 600; background: #fafafa; }
  .status { font-weight: 600; } .bad { color: #b42318; } .good { color: #067647; }
  form { display: inline; } button { cursor: pointer; margin: 0 .25rem .25rem 0; }
  .muted { color: #666; } .notice { background: #fff8e1; padding: .75rem 1rem; margin-bottom: 1rem; }
</style></head><body>${body}</body></html>`;
}

export const adminRouter = Router();
adminRouter.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 200, standardHeaders: 'draft-8', legacyHeaders: false }));
adminRouter.use(requireAdmin, sameOriginPosts);

adminRouter.get('/', async (_req, res) => {
  const subs = await subscriptions().find({ order: { createdAt: 'DESC' }, take: 200 });
  const counts: { subscriptionId: number; paid: string; missing: string }[] = await payments()
    .createQueryBuilder('p')
    .select('p.subscriptionId', 'subscriptionId')
    .addSelect('COUNT(*)', 'paid')
    .addSelect('COUNT(*) FILTER (WHERE p.shopifyOrderId IS NULL)', 'missing')
    .groupBy('p.subscriptionId')
    .getRawMany();
  const bySub = new Map(counts.map((c) => [Number(c.subscriptionId), c]));

  const rows = subs
    .map((s) => {
      const c = bySub.get(s.id);
      const statusClass = ['pending', 'halted'].includes(s.status) ? 'bad' : s.status === 'active' ? 'good' : '';
      const actions = FINAL_STATUSES.includes(s.status)
        ? ''
        : `<form method="post" action="/admin/subscriptions/${s.id}/cancel">
             <button name="when" value="cycle_end">Cancel at cycle end</button>
             <button name="when" value="now">Cancel now</button>
           </form>`;
      return `<tr>
        <td>${escapeHtml(s.name)}<br><span class="muted">${escapeHtml(s.email)} · ${escapeHtml(s.phone)}</span></td>
        <td>${escapeHtml(s.razorpaySubscriptionId)}<br><span class="muted">${escapeHtml(s.planId)}</span></td>
        <td class="status ${statusClass}">${escapeHtml(s.status)}</td>
        <td>${formatDate(s.nextChargeAt)}</td>
        <td>${c ? escapeHtml(c.paid) : 0}${c && Number(c.missing) ? ` <span class="bad">(${escapeHtml(c.missing)} without order)</span>` : ''}</td>
        <td>${formatDate(s.createdAt)}</td>
        <td>${actions}</td>
      </tr>`;
    })
    .join('');

  res.send(
    page(
      'Subscriptions',
      `<h1>Subscriptions</h1>
       <form method="post" action="/admin/daily-check"><button>Run daily check now</button></form>
       <p class="muted">Latest ${subs.length} subscriptions. JSON: <a href="/admin/api/subscriptions">/admin/api/subscriptions</a></p>
       <table><thead><tr><th>Customer</th><th>Razorpay</th><th>Status</th><th>Next charge</th>
       <th>Payments</th><th>Created</th><th></th></tr></thead>
       <tbody>${rows || '<tr><td colspan="7" class="muted">No subscriptions yet.</td></tr>'}</tbody></table>`
    )
  );
});

adminRouter.get('/api/subscriptions', async (_req, res) => {
  const subs = await subscriptions().find({ order: { createdAt: 'DESC' }, take: 500 });
  const allPayments = await payments().find({ order: { createdAt: 'DESC' } });
  res.json(subs.map((s) => ({ ...s, payments: allPayments.filter((p) => p.subscriptionId === s.id) })));
});

adminRouter.post('/subscriptions/:id/cancel', async (req, res) => {
  const sub = await subscriptions().findOneBy({ id: Number(req.params.id) });
  if (!sub) {
    res.status(404).send('Subscription not found');
    return;
  }
  const atCycleEnd = (req.body as { when?: string } | undefined)?.when === 'cycle_end';
  const rz = await cancelSubscription(sub.razorpaySubscriptionId, atCycleEnd);
  await subscriptions().update(sub.id, { status: rz.status, nextChargeAt: fromUnix(rz.charge_at) });
  res.redirect(303, '/admin');
});

adminRouter.post('/daily-check', async (_req, res) => {
  const summary = await runDailyCheck();
  const list = (items: string[]) => (items.length ? `<ul>${items.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</ul>` : '<p>None.</p>');
  res.send(
    page(
      'Daily check',
      `<h1>Daily check finished</h1>
       <p>Checked ${summary.checked} subscriptions, ${summary.statusChanges} status changes,
          ${summary.missedPayments} missed payments recovered, ${summary.ordersCreated} orders created.</p>
       <h2>Payment problems</h2>${list(summary.needsAttention)}
       <h2>Errors</h2>${list(summary.errors)}
       <p><a href="/admin">Back to subscriptions</a></p>`
    )
  );
});
