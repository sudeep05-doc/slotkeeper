// Runs against a real PostgreSQL server with real parallel connections.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import EmbeddedPostgres from 'embedded-postgres';
import { createApp } from '../server/app.ts';
import { openDb, type Db } from '../server/db.ts';
import { kit, wed } from './kit.ts';

const dir = mkdtempSync(join(tmpdir(), 'slotkeeper-'));
const port = 20_000 + (process.pid % 20_000);
const pg = new EmbeddedPostgres({ databaseDir: dir, port, user: 'postgres', password: 'postgres', persistent: false, onLog: () => {}, onError: () => {} });
let db: Db;
before(async () => {
  await pg.initialise();
  await pg.start();
  db = await openDb(`postgres://postgres:postgres@localhost:${port}/postgres`);
});
after(async () => {
  await db?.close();
  await pg.stop();
  rmSync(dir, { recursive: true, force: true });
});
const fresh = () => kit({}, db);
const settle = async (jobs: Promise<unknown>[]) => {
  const results = await Promise.allSettled(jobs);
  const codes = results.filter((r) => r.status === 'rejected').map((r) => (r as PromiseRejectedResult).reason.code);
  return { won: results.filter((r) => r.status === 'fulfilled').length, codes };
};
const overlaps = async () => (await db.query(
  `SELECT count(*)::int AS n FROM bookings a JOIN bookings b ON a.id < b.id AND a.staff_id = b.staff_id
     AND a.status IN ('held','confirmed','blocked') AND b.status IN ('held','confirmed','blocked')
     AND a.starts_at < b.busy_until AND b.starts_at < a.busy_until`))[0]!.n;

test('200 people want the same slot at once: one gets it, 199 are told it is taken', async (t) => {
  const k = await fresh();
  const began = performance.now();
  const { won, codes } = await settle(Array.from({ length: 200 }, (_, i) => k.book(wed('10:00'), { email: `p${i}@example.com` })));
  t.diagnostic(`200 requests settled in ${Math.round(performance.now() - began)} ms`);
  assert.equal(won, 1);
  assert.deepEqual(new Set(codes), new Set(['taken']));
  assert.equal(await overlaps(), 0);
});
test('300 mixed requests for overlapping times never overlap', async () => {
  const k = await fresh();
  const times = ['10:00', '10:15', '10:30', '10:45', '11:00', '11:15', '14:15', '14:30', '14:45', '15:00', '16:00', '16:15'];
  const { won, codes } = await settle(Array.from({ length: 300 }, (_, i) => k.book(wed(times[i % times.length]!), { staffId: i % 3 === 0 ? 0 : 2, serviceId: i % 2 ? 1 : 5, email: `p${i}@example.com` })));
  assert.ok(won >= 5);
  assert.deepEqual(new Set(codes), new Set(['taken']));
  assert.equal(await overlaps(), 0);
});
test('the database alone refuses an overlap, even if the app has a bug', async () => {
  const k = await fresh();
  await k.book(wed('10:00'));
  await assert.rejects(db.query(`INSERT INTO bookings (ref,staff_id,status,starts_at,ends_at,busy_until) VALUES ('BUG',2,'confirmed',$1,$2,$2)`, [wed('10:30'), wed('11:30')]), /no_double_booking/);
});
test('the same payment event delivered 20 times at once confirms once', async () => {
  const k = await fresh();
  const b = await k.book(wed('10:00'));
  const got = await Promise.all(Array.from({ length: 20 }, (_, i) => k.engine.paid(k.refOf(b.payUrl), 'ch', i % 2 ? 'evt-race' : `evt-${i}`)));
  assert.equal(got.filter((g) => g === 'confirmed').length, 1);
  assert.equal((await db.query(`SELECT 1 FROM emails WHERE booking_id = $1`, [b.id])).length, 1);
});
test('paying and cancelling at the same moment never keeps money for nothing', async () => {
  const k = await fresh();
  for (let i = 0; i < 15; i++) {
    const b = await k.book(wed('10:00'), { email: `r${i}@example.com` });
    await Promise.allSettled([k.engine.paid(k.refOf(b.payUrl), 'ch'), k.engine.cancel(b.id, 'customer')]);
    assert.equal(await k.status(b.id), 'cancelled');
    assert.equal(await k.payment(b.id), 'refunded');
  }
});
test('two bookings moved to one free time: only one moves', async () => {
  const k = await fresh();
  const ids: string[] = [];
  for (const t of ['10:00', '11:00', '12:00']) { const b = await k.book(wed(t), { email: `${t}@example.com` }); await k.engine.paid(k.refOf(b.payUrl), 'ch'); ids.push(b.id); }
  const { won, codes } = await settle(ids.map((id) => k.engine.move(id, wed('16:00'), 'customer')));
  assert.equal(won, 1);
  assert.deepEqual(codes, ['taken', 'taken']);
  assert.equal(await overlaps(), 0);
});

test('nobody ends up booked with a person who is removed while the booking is being saved', { timeout: 20_000 }, async (t) => {
  const k = await fresh();
  const server = createApp(k.engine, undefined, { limits: false, dist: 'no-such-folder' }).listen(0);
  t.after(() => { server.close(); server.closeAllConnections(); });
  await new Promise((ok) => server.once('listening', ok));
  const url = `http://localhost:${(server.address() as AddressInfo).port}/api/admin`;
  const door = await fetch(`${url}/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'owner@example.com', password: 'test-password-1' }) });
  const headers = { cookie: door.headers.get('set-cookie')!.split(';')[0]! };
  // An old visit, so removing Dev puts them away instead of deleting them.
  await db.query(`INSERT INTO bookings (ref, staff_id, service_id, status, starts_at, ends_at, busy_until) VALUES ('OLD', 2, 1, 'completed', '2026-12-01T10:00Z', '2026-12-01T11:00Z', '2026-12-01T11:00Z')`);
  const waiting = async (n: number) => {
    for (let i = 0; i < 200; i++) {
      if ((await db.query('SELECT count(DISTINCT pid)::int AS n FROM pg_locks WHERE NOT granted'))[0]!.n >= n) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.fail(`expected ${n} waiting`);
  };
  let booking!: Promise<unknown>, removal!: Promise<Response>;
  // Holding Dev's row stops the booking after it has seen that Dev is free, but before it is saved.
  await db.tx(async (sql) => {
    await sql.query('SELECT 1 FROM staff WHERE id = 2 FOR UPDATE');
    booking = k.book(wed('10:00'));
    await waiting(1);
    removal = fetch(`${url}/staff/2`, { method: 'DELETE', headers });
    await waiting(2);
  });
  await booking;
  const refused = await removal;
  assert.deepEqual([refused.status, ((await refused.json()) as any).code], [409, 'has_bookings']);
  assert.equal((await db.query('SELECT active FROM staff WHERE id = 2'))[0]!.active, true);
});
