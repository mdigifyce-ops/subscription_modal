import 'dotenv/config';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { Payment, Subscription, WebhookEvent } from './entities';

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error('DATABASE_URL must be set to initialize the database.');
}

export const AppDataSource = new DataSource({
  type: 'postgres',
  url: databaseUrl,
  entities: [Subscription, Payment, WebhookEvent],
  synchronize: false,
  logging: true
});