<?php

declare(strict_types=1);

namespace App\Services;

use App\Db;
use App\Logger;
use App\Repo;

final class Orders
{
    /**
     * Creates the Shopify order for a captured payment, if it doesn't have one yet.
     * Safe to call again (the webhook and the daily job both use it for retries), and a per-payment
     * Postgres lock stops two callers from creating the same order at once.
     * Returns the order name, or null if another caller holds the lock or the order already exists.
     */
    public static function fulfilPayment(int $paymentId): ?string
    {
        $result = Db::transaction(static function () use ($paymentId): ?array {
            $lock = Db::one('SELECT pg_try_advisory_xact_lock(CAST(? AS bigint)) AS "locked"', [$paymentId]);
            if (!$lock || !in_array($lock['locked'], [true, 't', 1, '1'], true)) {
                return null;
            }

            $payment = Repo::paymentById($paymentId);
            if (!$payment || $payment['shopifyOrderId']) {
                return null;
            }

            $sub = Repo::subscriptionById($payment['subscriptionId']);
            if (!$sub['shopifyCustomerId']) {
                $sub['shopifyCustomerId'] = Shopify::findOrCreateCustomer($sub['email'], $sub['name'], $sub['phone']);
                Repo::updateSubscription($sub['id'], ['shopifyCustomerId' => $sub['shopifyCustomerId']]);
            }

            $order = Shopify::createPaidOrder([
                'customerId' => $sub['shopifyCustomerId'],
                'email' => $sub['email'],
                'name' => $sub['name'],
                'phone' => $sub['phone'],
                'variantId' => $sub['shopifyVariantId'],
                'shippingAddress' => $sub['shippingAddress'],
                'amountPaise' => $payment['amountPaise'],
                'razorpayPaymentId' => $payment['razorpayPaymentId'],
                'razorpaySubscriptionId' => $sub['razorpaySubscriptionId'],
            ]);

            Db::run(
                'UPDATE "payment" SET "shopifyOrderId" = ?, "shopifyOrderName" = ? WHERE "id" = ?',
                [$order['id'], $order['name'], $payment['id']]
            );
            Logger::info('Created Shopify order', ['paymentId' => $payment['razorpayPaymentId'], 'order' => $order['name']]);
            return ['order' => $order, 'payment' => $payment, 'sub' => $sub];
        });

        if (!$result) {
            return null;
        }
        Email::sendPaymentReceipt($result['sub']['email'], $result['sub']['name'], $result['payment']['amountPaise'], $result['order']['name']);
        return $result['order']['name'];
    }
}
