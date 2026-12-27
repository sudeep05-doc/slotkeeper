import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Config {
  production: boolean;
  demo: boolean;
  publicUrl: string;
  databaseUrl: string;
  dataDir: string;
  stripeKey: string;
  stripeWebhookSecret: string;
  brevoKey: string;
  mailFrom: string;
  adminEmail: string;
  adminPassword: string;
  sessionSecret: string;
  jobsSecret: string;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production';
  const demo = env.DEMO_MODE !== '0';
  const config: Config = {
    production,
    demo,
    publicUrl: (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || 'http://localhost:5173').replace(/\/$/, ''),
    databaseUrl: env.DATABASE_URL || '',
    dataDir: env.DATA_DIR || 'data',
    stripeKey: env.STRIPE_SECRET_KEY || '',
    stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET || '',
    brevoKey: env.BREVO_API_KEY || '',
    mailFrom: env.MAIL_FROM || '',
    adminEmail: (env.ADMIN_EMAIL || '').trim().toLowerCase(),
    adminPassword: env.ADMIN_PASSWORD || '',
    sessionSecret: env.SESSION_SECRET || '',
    jobsSecret: env.JOBS_SECRET || '',
  };
  if (config.stripeKey && !/^(sk|rk)_test_/.test(config.stripeKey)) {
    throw new Error('Only Stripe test keys are accepted. This app never takes real money.');
  }
  if (config.stripeKey && !config.stripeWebhookSecret) throw new Error('STRIPE_WEBHOOK_SECRET is required with STRIPE_SECRET_KEY.');
  if (!demo && (!config.adminEmail || config.adminPassword.length < 12)) {
    throw new Error('Set ADMIN_EMAIL and an ADMIN_PASSWORD of at least 12 characters, or turn DEMO_MODE on.');
  }
  if (production && config.sessionSecret.length < 32) throw new Error('SESSION_SECRET must have at least 32 characters.');
  config.sessionSecret ||= localSecret(config.dataDir);
  return config;
}

/** On your own computer, a secret is made once and kept, so booking links survive a restart. */
function localSecret(dir: string): string {
  const file = join(dir, 'secret');
  if (existsSync(file)) return readFileSync(file, 'utf8');
  mkdirSync(dir, { recursive: true });
  const secret = randomBytes(32).toString('hex');
  writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}
