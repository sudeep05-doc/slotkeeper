import type { Config } from '../server/config.ts';
import { openDb, type Db } from '../server/db.ts';
import { createEngine } from '../server/engine.ts';
import type { PaymentProvider } from '../server/payments.ts';

export const HOUR = 3_600_000;
/** Monday 4 January 2027, 09:00 in Kolkata. Tests move this clock themselves. */
export const MONDAY = Date.parse('2027-01-04T03:30:00Z');

export const config = (over: Partial<Config> = {}): Config => ({
  production: false, demo: false, publicUrl: 'http://app.test', databaseUrl: '', dataDir: '', stripeKey: '', stripeWebhookSecret: '', brevoKey: '', mailFrom: '',
  adminEmail: 'owner@example.com', adminPassword: 'test-password-1', sessionSecret: 's'.repeat(40), jobsSecret: 'jobs-secret', ...over,
});

let shared: Promise<Db> | undefined;

export async function kit(over: Partial<Config> = {}, db?: Db) {
  const clock = { now: MONDAY };
  const sent: { to: string; subject: string; body: string }[] = [];
  const calls = { refunds: [] as string[], expired: [] as string[] };
  const fail = { checkout: false, refund: false, mail: false };
  let n = 0;
  const provider: PaymentProvider = {
    name: 'demo',
    async createCheckout() {
      if (fail.checkout) throw new Error('down');
      const ref = `pay_${process.pid}_${++n}_${Math.random()}`;
      return { ref, url: `/pay/${ref}` };
    },
    async expire(ref) { calls.expired.push(ref); },
    async refund(_charge, key) {
      if (fail.refund) throw new Error('down');
      calls.refunds.push(key);
    },
  };
  const c = config(over);
  shared ??= db ? undefined : openDb('');
  const store = db ?? (await shared!);
  // Start each test from an empty, freshly seeded shop.
  await store.query('TRUNCATE bookings, webhook_events CASCADE');
  await store.query('DELETE FROM shop');
  const engine = createEngine({
    db: store, config: c, provider, now: () => clock.now,
    send: async (m) => { if (fail.mail) throw new Error('down'); sent.push(m); },
  });
  await engine.setUp();
  const book = (start: string, more: object = {}) => engine.book({
    serviceId: 1, staffId: 2, start, name: 'Asha Test', email: 'guest@example.com', phone: '', note: '', requestKey: crypto.randomUUID(), ...more,
  });
  const refOf = (payUrl: string | null) => payUrl!.replace('/pay/', '');
  const status = async (id: string) => (await engine.db.query('SELECT status FROM bookings WHERE id = $1', [id]))[0]!.status as string;
  const payment = async (id: string) => (await engine.db.query('SELECT status FROM payments WHERE booking_id = $1', [id]))[0]?.status as string;
  return { engine, clock, sent, calls, fail, book, refOf, status, payment };
}
/** A time on Wednesday 6 January 2027, in the shop's time zone. */
export const wed = (time: string) => new Date(`2027-01-06T${time}:00+05:30`).toISOString();
