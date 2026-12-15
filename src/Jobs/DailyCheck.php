<?php

declare(strict_types=1);

namespace App\Jobs;

use App\Db;
use App\Logger;
use App\Repo;
use App\Services\Email;
use App\Services\Orders;
use App\Services\Razorpay;

final class DailyCheck
{
    /**
     * Catches anything the webhooks missed:
     * 1. syncs every open subscription's status and next charge date from Razorpay,
     * 2. records paid charges that never reached us as a webhook,
     * 3. creates Shopify orders for paid charges that still have none.
     *
     * @return array{checked: int, statusChanges: int, missedPayments: int, ordersCreated: int, errors: list<string>, needsAttention: list<string>}
     */
    public static function run(): array
    {
        $summary = ['checked' => 0, 'statusChanges' => 0, 'missedPayments' => 0, 'ordersCreated' => 0, 'errors' => [], 'needsAttention' => []];

        foreach (Repo::openSubscriptions() as $sub) {
            try {
                $rz = Razorpay::fetchSubscription($sub['razorpaySubscriptionId']);
                $summary['checked']++;

                if ($rz['status'] !== $sub['status']) {
                    $summary['statusChanges']++;
                }
                Repo::updateSubscription($sub['id'], ['status' => $rz['status'], 'nextChargeAt' => Db::fromUnix($rz['charge_at'] ?? null)]);

                if ($rz['status'] === 'pending' || $rz['status'] === 'halted') {
                    $summary['needsAttention'][] = "{$sub['email']}: {$sub['razorpaySubscriptionId']} is {$rz['status']}";
                }

                if ((int) ($rz['paid_count'] ?? 0) > Repo::countPayments($sub['id'])) {
                    foreach (Razorpay::listPaidInvoices($sub['razorpaySubscriptionId']) as $invoice) {
                        $inserted = Repo::insertPaymentIfNew(
                            $sub['id'],
                            (string) $invoice['payment_id'],
                            (int) ($invoice['amount_paid'] ?? $invoice['amount'] ?? 0),
                            'captured',
                            Db::fromUnix($invoice['paid_at'] ?? null)
                        );
                        if ($inserted) {
                            $summary['missedPayments']++;
                        }
                    }
                }
            } catch (\Throwable $error) {
                Logger::error('Daily sync failed', ['err' => $error, 'razorpaySubscriptionId' => $sub['razorpaySubscriptionId']]);
                $summary['errors'][] = "Sync {$sub['razorpaySubscriptionId']}: {$error->getMessage()}";
            }
        }

        foreach (Repo::unfulfilledPayments() as $payment) {
            try {
                if (Orders::fulfilPayment($payment['id'])) {
                    $summary['ordersCreated']++;
                }
            } catch (\Throwable $error) {
                Logger::error('Could not create Shopify order', ['err' => $error, 'paymentId' => $payment['razorpayPaymentId']]);
                $summary['errors'][] = "Order for {$payment['razorpayPaymentId']}: {$error->getMessage()}";
            }
        }

        Logger::info('Daily check finished', $summary);

        if ($summary['errors'] || $summary['needsAttention'] || $summary['missedPayments']) {
            Email::sendAdminAlert('Daily check', implode("\n", [
                "Checked {$summary['checked']} subscriptions, {$summary['statusChanges']} status changes.",
                "Recovered {$summary['missedPayments']} missed payments, created {$summary['ordersCreated']} orders.",
                $summary['needsAttention'] ? "\nPayment problems:\n" . implode("\n", $summary['needsAttention']) : '',
                $summary['errors'] ? "\nErrors:\n" . implode("\n", $summary['errors']) : '',
            ]));
        }

        return $summary;
    }
}
