import { existsSync } from 'node:fs';
import { join } from 'node:path';
if (existsSync('.env')) process.loadEnvFile('.env');

const { createApp } = await import('./app.ts');
const { readConfig } = await import('./config.ts');
const { openDb } = await import('./db.ts');
const { createEngine } = await import('./engine.ts');
const { openMail } = await import('./mail.ts');
const { openPayments } = await import('./payments.ts');

const config = readConfig();
const db = await openDb(config.databaseUrl, join(config.dataDir, 'db'));
const { provider, stripe } = openPayments(config);
const engine = createEngine({ db, config, provider, send: openMail(config) });
await engine.setUp();

const jobs = () => engine.runJobs().catch((e) => console.error('Background work failed:', e.message));
const timer = setInterval(jobs, 20_000);
void jobs();
engine.bus.on('changed', () => setTimeout(() => engine.deliverMail().catch((e) => console.error('Email failed:', e.message)), 200));

const port = Number(process.env.PORT) || 8787;
const server = createApp(engine, stripe).listen(port, () => {
  console.log(`Slotkeeper is on http://localhost:${port}  (database: ${config.databaseUrl ? 'Postgres' : 'embedded'}, payments: ${provider.name}, demo: ${config.demo})`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    clearInterval(timer);
    server.close();
    server.closeAllConnections();
    void db.close().finally(() => process.exit(0));
  });
}
