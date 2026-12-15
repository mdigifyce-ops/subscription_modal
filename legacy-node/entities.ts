import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn
} from 'typeorm';

@Entity()
export class Subscription {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index({ unique: true })
  @Column({ type: 'varchar' })
  razorpaySubscriptionId!: string;

  @Column({ type: 'varchar', nullable: true })
  razorpayCustomerId?: string;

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

  @Column({ type: 'varchar', default: 'created' })
  status!: string;

  @Column({ type: 'timestamptz', nullable: true })
  nextChargeAt?: Date;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}

@Entity()
export class Payment {
  @PrimaryGeneratedColumn()
  id!: number;

  @ManyToOne(() => Subscription)
  subscription!: Subscription;

  @Index({ unique: true })
  @Column({ type: 'varchar' })
  razorpayPaymentId!: string;

  @Column({ type: 'int' })
  amountPaise!: number;

  @Column({ type: 'varchar' })
  status!: string;

  @Column({ type: 'varchar', nullable: true })
  shopifyOrderId?: string;

  @Column({ type: 'timestamptz', nullable: true })
  paidAt?: Date;

  @CreateDateColumn()
  createdAt!: Date;
}

@Entity()
export class WebhookEvent {
  @PrimaryGeneratedColumn()
  id!: number;

  @Index({ unique: true })
  @Column({ type: 'varchar' })
  eventId!: string;

  @CreateDateColumn()
  createdAt!: Date;
}
