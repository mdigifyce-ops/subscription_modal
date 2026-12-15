-- Same schema the Node app created (TypeORM migration Init1764806400000).
-- IF NOT EXISTS: a database the Node app already set up is left as it is.

CREATE TABLE IF NOT EXISTS "subscription" (
  "id" SERIAL PRIMARY KEY,
  "razorpaySubscriptionId" varchar NOT NULL,
  "razorpayCustomerId" varchar,
  "shopifyCustomerId" varchar,
  "planId" varchar NOT NULL,
  "shopifyVariantId" varchar NOT NULL,
  "name" varchar NOT NULL,
  "email" varchar NOT NULL,
  "phone" varchar NOT NULL,
  "shippingAddress" jsonb NOT NULL,
  "status" varchar NOT NULL DEFAULT 'created',
  "nextChargeAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_subscription_razorpay_id" ON "subscription" ("razorpaySubscriptionId");

CREATE TABLE IF NOT EXISTS "payment" (
  "id" SERIAL PRIMARY KEY,
  "subscriptionId" integer NOT NULL REFERENCES "subscription" ("id") ON DELETE CASCADE,
  "razorpayPaymentId" varchar NOT NULL,
  "amountPaise" integer NOT NULL,
  "status" varchar NOT NULL,
  "shopifyOrderId" varchar,
  "shopifyOrderName" varchar,
  "paidAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_payment_razorpay_id" ON "payment" ("razorpayPaymentId");
CREATE INDEX IF NOT EXISTS "IDX_payment_subscription" ON "payment" ("subscriptionId");

CREATE TABLE IF NOT EXISTS "webhook_event" (
  "id" SERIAL PRIMARY KEY,
  "eventId" varchar NOT NULL,
  "event" varchar NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_webhook_event_id" ON "webhook_event" ("eventId");
