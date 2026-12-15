import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { env } from '../config/env';
import { Payment, Subscription, WebhookEvent } from './entities';
import { Init1764806400000 } from './migrations/1764806400000-Init';

export const AppDataSource = new DataSource({
  type: 'postgres',
  url: env.DATABASE_URL,
  entities: [Subscription, Payment, WebhookEvent],
  migrations: [Init1764806400000],
  // Pending migrations run on startup, so the tables exist before the server listens.
  migrationsRun: true,
  synchronize: false,
  logging: false
});

export const subscriptions = () => AppDataSource.getRepository(Subscription);
export const payments = () => AppDataSource.getRepository(Payment);
export const webhookEvents = () => AppDataSource.getRepository(WebhookEvent);
