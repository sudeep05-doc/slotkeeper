import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';
import { HOUR, kit, wed } from './kit.ts';

let base = '', cookie = '';
let k: Awaited<ReturnType<typeof kit>>;
const servers: any[] = [];
const db = openDb('');
async function start(demo = false) {
  k = await kit({ demo }, await db);
  const server = createApp(k.engine, undefined, { limits: false, dist: 'no-such-folder' }).listen(0);
  servers.push(server);
  await new Promise((ok) => server.once('listening', ok));
  base = `http://localhost:${(server.address() as AddressInfo).port}/api`;
  const door = await fetch(`${base}/admin/${demo ? 'demo' : 'login'}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'owner@example.com', password: 'test-password-1' }) });
  cookie = door.headers.get('set-cookie')!.split(';')[0]!;
}
before(() => start());
beforeEach(() => start());
after(() => servers.forEach((s) => { s.close(); s.closeAllConnections(); }));

async function send(method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, { method, headers: { cookie, 'content-type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json()) as any };
}
const cut = { name: 'Haircut and finish', about: 'x', minutes: 45, buffer: 15, price: 90000, deposit: 20000, staff: [1, 2, 3] };
const shop = async () => (await send('GET', '/shop')).body;
const times = async (service: number, staff = 2) => (await send('GET', `/slots?service=${service}&staff=${staff}&from=2027-01-06&days=1`)).body.days?.[0].slots.map((s: any) => s.start) ?? [];

test('settings are closed to anyone who isn’t signed in', async () => {
  cookie = '';
  for (const [m, p] of [['GET', '/admin/settings'], ['POST', '/admin/services'], ['PUT', '/admin/staff/1/hours'], ['DELETE', '/admin/staff/1'], ['POST', '/admin/settings/reset']]) assert.equal((await send(m!, p!, m === 'GET' ? undefined : {})).status, 401, p);
});

test('a new service can be booked straight away by the people who offer it', async () => {
  const made = await send('POST', '/admin/services', { name: 'Perm', about: '', minutes: 90, buffer: 0, price: 250050, deposit: 0, staff: [2] });
  assert.equal(made.status, 201);
  assert.ok(made.body.id >= 100);
  assert.equal((await shop()).services.at(-1).price, 250050);
  assert.ok((await times(made.body.id)).includes(wed('10:00')));
  assert.equal((await times(made.body.id, 3)).length, 0);
  const b = await k.book(wed('10:00'), { serviceId: made.body.id });
  assert.equal(await k.status(b.id), 'confirmed', 'no deposit, so it is booked at once');
});

test('a service nobody offers is hidden from customers', async () => {
  await send('PUT', '/admin/services/1', { ...cut, staff: [] });
  assert.ok(!(await shop()).services.some((s: any) => s.id === 1));
});

test('changing price and length leaves existing bookings alone, even when they move', async () => {
  const b = await k.book(wed('10:00'));
  await k.engine.paid(k.refOf(b.payUrl), 'c1');
  assert.equal((await send('PUT', '/admin/services/1', { ...cut, minutes: 120, buffer: 0, price: 500000, deposit: 100000 })).status, 200);
  const view = async () => (await send('GET', `/bookings/${b.id}/${b.sig}`)).body;
  assert.deepEqual([(await view()).price, (await view()).minutes], [90000, 45]);
  await k.engine.move(b.id, wed('18:15'), 'customer'); // only 45 minutes fit before closing at 19:00
  assert.deepEqual([(await view()).price, (await view()).minutes, (await view()).startsAt], [90000, 45, wed('18:15')]);
  assert.ok(!(await times(1)).includes(wed('17:15')), 'new bookings need the new two hours');
});

test('a customer can still move a booking for a service that was withdrawn', async () => {
  const b = await k.book(wed('10:00'));
  await k.engine.paid(k.refOf(b.payUrl), 'c2');
  await send('PUT', '/admin/services/1', { ...cut, staff: [1] });
  assert.equal((await send('DELETE', '/admin/services/1')).status, 200);
  assert.equal((await send('POST', '/bookings', { serviceId: 1, staffId: 0, start: wed('12:00'), name: 'A', email: 'a@example.com', requestKey: crypto.randomUUID() })).status, 404);
  assert.equal((await send('POST', `/bookings/${b.id}/${b.sig}/move`, { start: wed('16:00') })).status, 200);
});

test('a customer who saw the old price is asked to look again, and nothing is booked', async () => {
  const order = { serviceId: 1, staffId: 2, start: wed('10:00'), name: 'A', email: 'a@example.com', requestKey: crypto.randomUUID(), expect: { price: 90000, deposit: 20000, minutes: 45 } };
  await send('PUT', '/admin/services/1', { ...cut, price: 95000 });
  const refused = await send('POST', '/bookings', order);
  assert.deepEqual([refused.status, refused.body.code], [409, 'changed']);
  assert.equal((await k.engine.db.query('SELECT 1 FROM bookings')).length, 0);
  assert.equal((await send('POST', '/bookings', { ...order, expect: { ...order.expect, price: 95000 } })).status, 201);
});

test('bad settings are refused with a reason and the right field', async () => {
  const put = (more: object) => send('PUT', '/admin/services/1', { ...cut, ...more });
  for (const [more, field] of [[{ deposit: 90001 }, 'deposit'], [{ price: -1 }, 'price'], [{ price: 10.5 }, 'price'], [{ price: '900' }, 'price'], [{ name: '  ' }, 'name'], [{ minutes: 0 }, 'minutes'], [{ staff: 'all' }, 'staff']] as const) {
    const r = await put(more);
    assert.deepEqual([r.status, r.body.field], [400, field], JSON.stringify(more));
  }
  assert.equal((await put({ name: 'BEARD TRIM' })).body.code, 'name_used');
  assert.equal((await send('PUT', '/admin/services/999', { ...cut, name: 'New' })).status, 404);
  for (const hours of [[{ weekday: 1, opens: 600, closes: 600 }], [{ weekday: 8, opens: 600, closes: 700 }], [{ weekday: 1, opens: 600, closes: 1500 }], [{ weekday: 1, opens: 601, closes: 720 }], [{ weekday: 1, opens: 600, closes: 720 }, { weekday: 1, opens: 705, closes: 900 }]]) {
    assert.equal((await send('PUT', '/admin/staff/2/hours', { hours })).status, 400, JSON.stringify(hours));
  }
  assert.equal((await times(1)).length > 0, true, 'nothing was half-saved');
});

test('new hours apply at once, and bookings left outside them are pointed out', async () => {
  await k.engine.paid(k.refOf((await k.book(wed('10:00'))).payUrl), 'c3');
  const saved = await send('PUT', '/admin/staff/2/hours', { hours: [{ weekday: 3, opens: 720, closes: 900 }, { weekday: 7, opens: 0, closes: 1440 }] });
  assert.deepEqual((await times(1)).at(0), wed('12:00'));
  assert.deepEqual((await times(1)).at(-1), wed('14:15'));
  assert.deepEqual(saved.body.staff.find((s: any) => s.id === 2).outside.map((b: any) => b.startsAt), [wed('10:00')]);
  assert.equal((await shop()).hours.find((h: any) => h.weekday === 7).closes, 1440);
});

test('someone with upcoming bookings can’t be removed; afterwards they can come back', async () => {
  const b = await k.book(wed('10:00'));
  await k.engine.paid(k.refOf(b.payUrl), 'c4');
  const refused = await send('DELETE', '/admin/staff/2');
  assert.deepEqual([refused.status, refused.body.code], [409, 'has_bookings']);
  assert.match(refused.body.error, /Dev still has 1 upcoming booking\. Move or cancel it first/);
  await k.engine.cancel(b.id, 'shop');
  const gone = await send('DELETE', '/admin/staff/2');
  assert.equal(gone.body.staff.find((s: any) => s.id === 2).active, false, 'kept, because there is a past booking');
  assert.ok(!(await shop()).staff.some((s: any) => s.id === 2));
  assert.equal((await times(1)).length, 0);
  assert.equal((await send('POST', '/admin/blocks', { staffId: 2, start: wed('10:00'), minutes: 60, reason: 'Lunch' })).status, 404);
  await send('POST', '/admin/staff/2/restore');
  assert.ok((await times(1)).length > 0, 'hours and services came back too');
});

test('a late payment for someone who has left is refunded', async () => {
  const b = await k.book(wed('10:00'));
  k.clock.now += 11 * 60_000;
  await k.engine.runJobs();
  assert.equal((await send('DELETE', '/admin/staff/2')).status, 200);
  assert.equal(await k.engine.paid(k.refOf(b.payUrl), 'c5'), 'refunded');
});

test('unused entries are deleted, ids are never reused, and the last one stays', async () => {
  const make = () => send('POST', '/admin/staff', { name: 'Zed', title: 'Trainee', services: [1] });
  const first = await make();
  const after1 = await send('DELETE', `/admin/staff/${first.body.id}`);
  assert.ok(!after1.body.staff.some((s: any) => s.name === 'Zed'));
  assert.ok((await make()).body.id > first.body.id);
  for (const id of [1, 2, 3, 4]) assert.equal((await send('DELETE', `/admin/services/${id}`)).status, 200);
  assert.equal((await send('DELETE', '/admin/services/5')).body.code, 'last');
});

test('in the demo, nothing a visitor types is kept, and the sample comes back without losing bookings', async () => {
  await start(true);
  assert.equal((await send('PUT', '/admin/services/1', { ...cut, name: 'Something rude' })).status, 400);
  assert.equal((await send('POST', '/admin/staff', { name: 'Noor', title: 'Something rude', services: [1] })).status, 400);
  assert.equal((await send('PUT', '/admin/services/1', { ...cut, about: 'Something rude', price: 1234500 })).status, 200);
  assert.doesNotMatch(JSON.stringify(await shop()), /rude/);
  const extra = await send('POST', '/admin/services', { ...cut, name: 'Head massage' });
  const free = (await send('GET', `/slots?service=${extra.body.id}&from=2027-01-06&days=5`)).body.days.flatMap((d: any) => d.slots)[0];
  const b = await k.engine.book({ serviceId: extra.body.id, staffId: 0, start: free.start, name: 'A', email: 'a@example.com', phone: '', note: '', requestKey: crypto.randomUUID() });
  await k.engine.paid(k.refOf(b.payUrl), 'c6');
  const count = async () => (await k.engine.db.query('SELECT count(*)::int AS n FROM bookings'))[0]!.n;
  const before = await count();
  k.clock.now += HOUR + 1000;
  await k.engine.runJobs();
  const now = await shop();
  assert.deepEqual([now.services.length, now.services[0].price], [5, 90000]);
  assert.equal(await count(), before);
  assert.equal(await k.status(b.id), 'confirmed');
});

test('the restore button exists only in the demo', async () => {
  assert.equal((await send('POST', '/admin/settings/reset', {})).status, 404);
});
