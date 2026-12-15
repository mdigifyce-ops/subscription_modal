<?php

declare(strict_types=1);

namespace App\Routes;

use App\Config;
use App\Db;
use App\Http\Request;
use App\Http\Response;
use App\Jobs\DailyCheck;
use App\Repo;
use App\Services\Razorpay;

/** /admin pages, behind HTTP Basic auth. */
final class Admin
{
    /** HTTP Basic auth: any username, the password must equal ADMIN_PASSWORD. Returns false after sending a 401. */
    public static function requireAdmin(Request $request): bool
    {
        $parts = explode(' ', $request->header('authorization') ?? '', 2);
        if ($parts[0] === 'Basic' && !empty($parts[1])) {
            $decoded = (string) base64_decode($parts[1], true);
            $colon = strpos($decoded, ':');
            $password = $colon === false ? $decoded : substr($decoded, $colon + 1);
            if (hash_equals(hash('sha256', Config::str('ADMIN_PASSWORD'), true), hash('sha256', $password, true))) {
                return true;
            }
        }
        header('WWW-Authenticate: Basic realm="Subscriptions admin", charset="UTF-8"');
        Response::text('Login required', 401);
        return false;
    }

    /** Browsers resend Basic auth on cross-site form posts, so POSTs must come from this site. */
    public static function sameOriginPosts(Request $request): bool
    {
        if ($request->method !== 'POST') {
            return true;
        }
        $source = $request->header('origin') ?? $request->header('referer');
        $parts = $source ? parse_url($source) : false;
        if (is_array($parts) && isset($parts['host'])) {
            $host = strtolower($parts['host']) . (isset($parts['port']) ? ':' . $parts['port'] : '');
            if ($host === strtolower((string) $request->header('host'))) {
                return true;
            }
        }
        Response::text('Cross-site request blocked', 403);
        return false;
    }

    /** GET /admin */
    public static function index(Request $request): void
    {
        $subs = Repo::latestSubscriptions(200);
        $counts = Repo::paymentCounts();

        $rows = '';
        foreach ($subs as $s) {
            $c = $counts[$s['id']] ?? null;
            $statusClass = in_array($s['status'], ['pending', 'halted'], true) ? 'bad' : ($s['status'] === 'active' ? 'good' : '');
            $actions = in_array($s['status'], Repo::FINAL_STATUSES, true)
                ? ''
                : '<form method="post" action="/admin/subscriptions/' . $s['id'] . '/cancel">
                     <button name="when" value="cycle_end">Cancel at cycle end</button>
                     <button name="when" value="now">Cancel now</button>
                   </form>';
            $paid = $c ? (string) $c['paid'] : '0';
            if ($c && $c['missing']) {
                $paid .= ' <span class="bad">(' . $c['missing'] . ' without order)</span>';
            }
            $rows .= '<tr>
                <td>' . self::e($s['name']) . '<br><span class="muted">' . self::e($s['email']) . ' · ' . self::e($s['phone']) . '</span></td>
                <td>' . self::e($s['razorpaySubscriptionId']) . '<br><span class="muted">' . self::e($s['planId']) . '</span></td>
                <td class="status ' . $statusClass . '">' . self::e($s['status']) . '</td>
                <td>' . self::formatDate($s['nextChargeAt']) . '</td>
                <td>' . $paid . '</td>
                <td>' . self::formatDate($s['createdAt']) . '</td>
                <td>' . $actions . '</td>
              </tr>';
        }

        Response::html(self::page('Subscriptions', '<h1>Subscriptions</h1>
            <form method="post" action="/admin/daily-check"><button>Run daily check now</button></form>
            <p class="muted">Latest ' . count($subs) . ' subscriptions. JSON: <a href="/admin/api/subscriptions">/admin/api/subscriptions</a></p>
            <table><thead><tr><th>Customer</th><th>Razorpay</th><th>Status</th><th>Next charge</th>
            <th>Payments</th><th>Created</th><th></th></tr></thead>
            <tbody>' . ($rows ?: '<tr><td colspan="7" class="muted">No subscriptions yet.</td></tr>') . '</tbody></table>'));
    }

    /** GET /admin/api/subscriptions */
    public static function apiSubscriptions(Request $request): void
    {
        $byId = [];
        foreach (Repo::allPayments() as $payment) {
            $byId[$payment['subscriptionId']][] = $payment;
        }
        $subs = array_map(
            static fn (array $s): array => $s + ['payments' => $byId[$s['id']] ?? []],
            Repo::latestSubscriptions(500)
        );
        Response::json($subs);
    }

    /** POST /admin/subscriptions/{id}/cancel */
    public static function cancel(Request $request, string $id): void
    {
        $sub = Repo::subscriptionById((int) $id);
        if (!$sub) {
            Response::text('Subscription not found', 404);
            return;
        }
        $atCycleEnd = (($request->body() ?? [])['when'] ?? null) === 'cycle_end';
        $rz = Razorpay::cancelSubscription($sub['razorpaySubscriptionId'], $atCycleEnd);
        Repo::updateSubscription($sub['id'], ['status' => $rz['status'], 'nextChargeAt' => Db::fromUnix($rz['charge_at'] ?? null)]);
        Response::redirect('/admin');
    }

    /** POST /admin/daily-check */
    public static function dailyCheck(Request $request): void
    {
        set_time_limit(0);
        $summary = DailyCheck::run();
        $list = static fn (array $items): string => $items
            ? '<ul>' . implode('', array_map(static fn ($i) => '<li>' . self::e($i) . '</li>', $items)) . '</ul>'
            : '<p>None.</p>';

        Response::html(self::page('Daily check', '<h1>Daily check finished</h1>
            <p>Checked ' . $summary['checked'] . ' subscriptions, ' . $summary['statusChanges'] . ' status changes,
               ' . $summary['missedPayments'] . ' missed payments recovered, ' . $summary['ordersCreated'] . ' orders created.</p>
            <h2>Payment problems</h2>' . $list($summary['needsAttention']) . '
            <h2>Errors</h2>' . $list($summary['errors']) . '
            <p><a href="/admin">Back to subscriptions</a></p>'));
    }

    private static function e(mixed $value): string
    {
        return htmlspecialchars((string) ($value ?? ''), ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }

    /** "15 Dec 2026, 9:00 am" in India time, or a dash. */
    private static function formatDate(?string $iso): string
    {
        if ($iso === null) {
            return '—';
        }
        return (new \DateTimeImmutable($iso))->setTimezone(new \DateTimeZone('Asia/Kolkata'))->format('j M Y, g:i a');
    }

    private static function page(string $title, string $body): string
    {
        return '<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>' . self::e($title) . '</title>
<style>
  body { font: 14px/1.5 system-ui, sans-serif; margin: 2rem; color: #1a1a1a; }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; padding: .5rem; border-bottom: 1px solid #e5e5e5; vertical-align: top; }
  th { font-weight: 600; background: #fafafa; }
  .status { font-weight: 600; } .bad { color: #b42318; } .good { color: #067647; }
  form { display: inline; } button { cursor: pointer; margin: 0 .25rem .25rem 0; }
  .muted { color: #666; } .notice { background: #fff8e1; padding: .75rem 1rem; margin-bottom: 1rem; }
</style></head><body>' . $body . '</body></html>';
    }
}
