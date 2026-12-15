import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn
} from 'typeorm';

export interface ShippingAddress {
  address1: string;
  address2?: string;
  city: string;
  provinceCode: string;
  zip: string;
  countryCode: string;
}

/** Razorpay statuses after which a subscription never charges again. */
export const FINAL_STATUSES = ['cancelled', 'completed', 'expired'];

@Entity()
export class Subscription {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index('UQ_subscription_razorpay_id', { unique: true })
  @Column({ type: 'varchar' })
  razorpaySubscriptionId!: string;

  @Column({ type: 'varchar', nullable: true })
  razorpayCustomerId?: string | null;

  @Column({ type: 'varchar', nullable: true })
  shopifyCustomerId?: string | null;

  @Column({ type: 'varchar' })
  planId!: string;

  @Column({ type: 'varchar' })
  shopifyVariantId!: string;

  @Column({ type: 'varchar' })
  name!: string;

  @Column({ type: 'varchar' })
  email!: string;

  @Column({ type: 'varchar' })
  phone!: string;

  @Column({ type: 'jsonb' })
  shippingAddress!: ShippingAddress;

  /** Mirrors the Razorpay subscription status. */
  @Column({ type: 'varchar', default: 'created' })
  status!: string;

  @Column({ type: 'timestamptz', nullable: true })
  nextChargeAt?: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}

@Entity()
export class Payment {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'int' })
  subscriptionId!: number;

  @ManyToOne(() => Subscription, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'subscriptionId' })
  subscription!: Subscription;

  @Index('UQ_payment_razorpay_id', { unique: true })
  @Column({ type: 'varchar' })
  razorpayPaymentId!: string;

  @Column({ type: 'int' })
  amountPaise!: number;

  @Column({ type: 'varchar' })
  status!: string;

  /** Set once the matching Shopify order exists; null means it still has to be created. */
  @Column({ type: 'varchar', nullable: true })
  shopifyOrderId?: string | null;

  @Column({ type: 'varchar', nullable: true })
  shopifyOrderName?: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  paidAt?: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}

/** Razorpay webhook event ids already handled, so retries are not processed twice. */
@Entity()
export class WebhookEvent {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index('UQ_webhook_event_id', { unique: true })
  @Column({ type: 'varchar' })
  eventId!: string;

  @Column({ type: 'varchar' })
  event!: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
