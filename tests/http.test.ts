import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import Stripe from 'stripe';
import { createApp } from '../server/app.ts';
import { readConfig } from '../server/config.ts';
import { openDb } from '../server/db.ts';
import { kit, wed } from './kit.ts';

const stripe = new Stripe('sk_test_not_a_real_key');
const secret = 'whsec_test';
let live: Awaited<ReturnType<typeof kit>>, demo: Awaited<ReturnType<typeof kit>>;
let L = '', D = '';
const servers: any[] = [];
before(async () => {
  live = await kit({ stripeWebhookSecret: secret });
  demo = await kit({ demo: true }, await openDb(''));
  const up = (k: typeof live, s?: Stripe) => new Promise<string>((ok) => {
    const server = createApp(k.engine, s, { limits: false, dist: 'no-such-folder' }).listen(0, () => ok(`http://localhost:${(server.address() as AddressInfo).port}/api`));
    servers.push(server);
  });
  [L, D] = await Promise.all([up(live, stripe), up(demo)]);
});
after(() => servers.forEach((s) => { s.close(); s.closeAllConnections(); }));

const post = (url: string, body: unknown = {}, headers: Record<string, string> = {}) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const form = (start: string, more = {}) => ({ serviceId: 1, staffId: 2, start, name: 'Real Person', email: 'Real@Example.com', requestKey: crypto.randomUUID(), ...more });

test('a private link opens only its own booking', async () => {
  const b: any = await (await post(`${L}/bookings`, form(wed('10:00')))).json();
  assert.equal((await fetch(`${L}/bookings/${b.id}/${b.sig}`)).status, 200);
  assert.equal((await fetch(`${L}/bookings/${b.id}/${b.sig.slice(0, -2)}xx`)).status, 404);
  assert.equal((await fetch(`${L}/bookings/${crypto.randomUUID()}/${b.sig}`)).status, 404);
  assert.equal((await fetch(`${L}/bookings/not-an-id/${b.sig}`)).status, 404);
});
test('bad input is refused with a clear message', async () => {
  for (const bad of [{ email: 'nope' }, { name: ' ' }, { start: 'tomorrow' }, { serviceId: "1' OR 1=1" }]) assert.equal((await post(`${L}/bookings`, form(wed('11:00'), bad))).status, 400);
  assert.equal((await fetch(`${L}/slots?service=1&from=2027-01-06&days=9999`)).status, 400);
  for (const odd of ['2027-01-06T10:07:00+05:30', '2020-01-06T10:00:00+05:30', '2028-01-05T10:00:00+05:30', '2027-01-06T03:00:00+05:30']) assert.equal((await post(`${L}/bookings`, form(odd))).status, 409, odd);
});
test('the admin is closed without a valid session', async () => {
  const week = `${L}/admin/week?from=2027-01-04`;
  assert.equal((await fetch(week)).status, 401);
  assert.equal((await fetch(week, { headers: { cookie: `slotkeeper=${Date.now() + 1e9}.forged` } })).status, 401);
  assert.equal((await post(`${L}/admin/demo`)).status, 404, 'no demo door outside the demo');
  assert.equal((await post(`${L}/admin/login`, { email: 'owner@example.com', password: 'wrong' })).status, 401);
  const ok = await post(`${L}/admin/login`, { email: 'owner@example.com', password: 'test-password-1' });
  const cookie = ok.headers.get('set-cookie')!;
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
  const res = await fetch(week, { headers: { cookie: cookie.split(';')[0]! } });
  assert.equal(res.status, 200);
  assert.ok(((await res.json()) as any).bookings.some((b: any) => b.email === 'real@example.com'));
});
test('the public demo never stores what visitors type', async () => {
  const slots: any = await (await fetch(`${D}/slots?service=1&from=2027-01-06`)).json();
  const start = slots.days.flatMap((d: any) => d.slots)[0];
  const res = await post(`${D}/bookings`, form(start.start, { staffId: start.staff[0], note: 'my secret', phone: '999' }));
  assert.equal(res.status, 201);
  const all = JSON.stringify([await demo.engine.db.query('SELECT * FROM bookings'), await demo.engine.db.query('SELECT * FROM emails')]);
  assert.doesNotMatch(all, /Real Person|real@example|my secret/i);
});
test('the soonest time for each service is offered, and updates after a booking', async () => {
  const next = async () => ((await (await fetch(`${D}/next`)).json()) as any).next as any[];
  const before = await next();
  assert.equal(before.length, 5);
  const first = before[0].slot;
  for (const staffId of first.staff) assert.equal((await post(`${D}/bookings`, form(first.start, { staffId }))).status, 201);
  assert.notEqual((await next())[0].slot.start, first.start);
});
test('the owner can search, and symbols are treated as plain text', async () => {
  const door = await post(`${D}/admin/demo`);
  const cookie = door.headers.get('set-cookie')!.split(';')[0]!;
  const find = async (q: string) => ((await (await fetch(`${D}/admin/search?q=${encodeURIComponent(q)}`, { headers: { cookie } })).json()) as any).found;
  assert.ok((await find('ishaan')).every((b: any) => b.name === 'Ishaan Rao'));
  assert.ok((await find('ishaan')).length > 0);
  assert.equal((await find('%%')).length, 0);
  assert.equal((await fetch(`${D}/admin/search?q=ishaan`)).status, 401);
});
test('Stripe events need a valid signature', async () => {
  const b: any = await (await post(`${L}/bookings`, form(wed('14:15'), { email: 's@example.com' }))).json();
  const event = { id: 'evt_http', object: 'event', type: 'checkout.session.completed', data: { object: { id: b.payUrl.replace('/pay/', ''), payment_status: 'paid', payment_intent: 'pi_1' } } };
  const payload = JSON.stringify(event);
  const send = (signature: string, body = payload) => fetch(`${L}/stripe/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': signature }, body });
  assert.equal((await send('t=1,v1=bad')).status, 400);
  const good = stripe.webhooks.generateTestHeaderString({ payload, secret });
  assert.equal((await send(good, payload.replace('pi_1', 'pi_2'))).status, 400, 'changed after signing');
  assert.equal(await live.status(b.id), 'held');
  assert.equal((await send(good)).status, 200);
  assert.equal((await send(good)).status, 200);
  assert.equal(await live.status(b.id), 'confirmed');
});
test('the job address needs its secret', async () => {
  assert.equal((await post(`${L}/jobs/run`)).status, 404);
  assert.equal((await post(`${L}/jobs/run`, {}, { authorization: 'Bearer jobs-secret' })).status, 200);
});
test('live Stripe keys and weak production settings are refused at start', () => {
  assert.throws(() => readConfig({ STRIPE_SECRET_KEY: 'sk_live_x', STRIPE_WEBHOOK_SECRET: 'x', SESSION_SECRET: 'x'.repeat(40) }), /test keys/);
  assert.throws(() => readConfig({ NODE_ENV: 'production' }), /SESSION_SECRET/);
  assert.throws(() => readConfig({ DEMO_MODE: '0', SESSION_SECRET: 'x'.repeat(40) }), /ADMIN_EMAIL/);
});
