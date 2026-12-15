import { MigrationInterface, QueryRunner } from 'typeorm';

export class Init1764806400000 implements MigrationInterface {
  name = 'Init1764806400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "subscription" (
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
      )`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_subscription_razorpay_id" ON "subscription" ("razorpaySubscriptionId")`
    );

    await queryRunner.query(`
      CREATE TABLE "payment" (
        "id" SERIAL PRIMARY KEY,
        "subscriptionId" integer NOT NULL REFERENCES "subscription" ("id") ON DELETE CASCADE,
        "razorpayPaymentId" varchar NOT NULL,
        "amountPaise" integer NOT NULL,
        "status" varchar NOT NULL,
        "shopifyOrderId" varchar,
        "shopifyOrderName" varchar,
        "paidAt" timestamptz,
        "createdAt" timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(`CREATE UNIQUE INDEX "UQ_payment_razorpay_id" ON "payment" ("razorpayPaymentId")`);
    await queryRunner.query(`CREATE INDEX "IDX_payment_subscription" ON "payment" ("subscriptionId")`);

    await queryRunner.query(`
      CREATE TABLE "webhook_event" (
        "id" SERIAL PRIMARY KEY,
        "eventId" varchar NOT NULL,
        "event" varchar NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(`CREATE UNIQUE INDEX "UQ_webhook_event_id" ON "webhook_event" ("eventId")`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "webhook_event"`);
    await queryRunner.query(`DROP TABLE "payment"`);
    await queryRunner.query(`DROP TABLE "subscription"`);
  }
}
