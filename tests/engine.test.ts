import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOUR, kit, wed } from './kit.ts';

const code = (c: string) => (e: any) => e.code === c;

test('paying turns a hold into a booking and writes one email', async () => {
  const k = await kit();
  const b = await k.book(wed('10:00'));
  assert.equal(await k.status(b.id), 'held');
  assert.equal(await k.engine.paid(k.refOf(b.payUrl), 'ch', 'evt1'), 'confirmed');
  assert.equal(await k.engine.paid(k.refOf(b.payUrl), 'ch', 'evt1'), 'ignored', 'same event again');
  assert.equal(await k.engine.paid(k.refOf(b.payUrl), 'ch', 'evt2'), 'ignored', 'different event, same payment');
  await k.engine.runJobs();
  assert.equal(k.sent.length, 1);
  assert.match(k.sent[0]!.body, /Wednesday 6 January at 10:00 AM[\s\S]*₹200[\s\S]*₹700[\s\S]*http:\/\/app\.test\/booking\//);
});
test('a retried request returns the same booking', async () => {
  const k = await kit();
  const requestKey = crypto.randomUUID();
  const [a, b] = await Promise.all([k.book(wed('10:00'), { requestKey }), k.book(wed('10:00'), { requestKey })]);
  assert.equal(a!.id, b!.id);
});
test('a held time is hidden, then offered again when the hold runs out', async () => {
  const k = await kit();
  const offered = async () => (await k.engine.slots({ serviceId: 1, staffId: 2, from: '2027-01-06', days: 1 })).days[0]!.slots.some((s) => s.start === wed('10:00'));
  const b = await k.book(wed('10:00'));
  assert.equal(await offered(), false);
  await assert.rejects(k.book(wed('10:15')), code('taken'));
  k.clock.now += 11 * 60_000;
  assert.equal(await offered(), true);
  await k.engine.runJobs();
  assert.equal(await k.status(b.id), 'expired');
  assert.equal(await k.payment(b.id), 'void');
  assert.equal(k.calls.expired.length, 1);
});
test('paying late still works when the time is free', async () => {
  const k = await kit();
  const b = await k.book(wed('10:00'));
  k.clock.now += 15 * 60_000;
  await k.engine.runJobs();
  assert.equal(await k.engine.paid(k.refOf(b.payUrl), 'ch'), 'confirmed');
  assert.equal(await k.status(b.id), 'confirmed');
});
test('paying late for a time someone else took is refunded in full', async () => {
  const k = await kit();
  const slow = await k.book(wed('10:00'));
  k.clock.now += 15 * 60_000;
  const quick = await k.book(wed('10:00'), { email: 'second@example.com' });
  await k.engine.paid(k.refOf(quick.payUrl), 'ch2');
  assert.equal(await k.engine.paid(k.refOf(slow.payUrl), 'ch1'), 'refunded');
  assert.equal(await k.payment(slow.id), 'refunded');
  assert.equal(await k.status(quick.id), 'confirmed');
  assert.equal(k.calls.refunds.length, 1);
  await k.engine.runJobs();
  assert.ok(k.sent.some((m) => m.subject === 'Your payment is being refunded'));
  assert.equal(k.calls.refunds.length, 1, 'never refunded twice');
});
test('paying after cancelling is refunded', async () => {
  const k = await kit();
  const b = await k.book(wed('10:00'));
  await k.engine.cancel(b.id, 'customer');
  assert.equal(await k.engine.paid(k.refOf(b.payUrl), 'ch'), 'refunded');
});
test('cancelling early refunds the deposit, cancelling late keeps it, and the shop always refunds', async () => {
  const k = await kit();
  const make = async (t: string) => { const b = await k.book(wed(t)); await k.engine.paid(k.refOf(b.payUrl), 'ch'); return b.id; };
  const [early, late, shop] = [await make('10:00'), await make('11:00'), await make('12:00')];
  await k.engine.cancel(early, 'customer');
  k.clock.now = Date.parse(wed('09:00'));
  await k.engine.cancel(late, 'customer');
  await k.engine.cancel(shop, 'shop');
  assert.deepEqual([await k.payment(early), await k.payment(late), await k.payment(shop)], ['refunded', 'paid', 'refunded']);
  await assert.rejects(k.engine.cancel(early, 'customer'), code('not_active'));
});
test('a failed refund is retried until it works', async () => {
  const k = await kit();
  const b = await k.book(wed('10:00'));
  await k.engine.paid(k.refOf(b.payUrl), 'ch');
  k.fail.refund = true;
  await k.engine.cancel(b.id, 'customer');
  assert.equal(await k.payment(b.id), 'refund_due');
  k.fail.refund = false;
  await k.engine.runJobs();
  assert.equal(await k.payment(b.id), 'refunded');
});
test('if the payment page is down, the time is released', async () => {
  const k = await kit();
  k.fail.checkout = true;
  await assert.rejects(k.book(wed('10:00')), code('payment_down'));
  k.fail.checkout = false;
  await k.book(wed('10:00'));
});
test('moving checks the new time and frees the old one', async () => {
  const k = await kit();
  const a = await k.book(wed('10:00')); await k.engine.paid(k.refOf(a.payUrl), 'ch');
  const b = await k.book(wed('12:00')); await k.engine.paid(k.refOf(b.payUrl), 'ch');
  await assert.rejects(k.engine.move(a.id, wed('12:15'), 'customer'), code('taken'));
  await k.engine.move(a.id, wed('10:15'), 'customer');
  await k.engine.move(a.id, wed('15:00'), 'customer');
  await k.book(wed('10:00'), { email: 'x@example.com' });
  k.clock.now = Date.parse(wed('09:00'));
  await assert.rejects(k.engine.move(a.id, wed('17:00'), 'customer'), code('too_late'));
});
test('one reminder is sent, a day ahead', async () => {
  const k = await kit();
  const b = await k.book(wed('15:00')); await k.engine.paid(k.refOf(b.payUrl), 'ch');
  await k.engine.runJobs();
  k.clock.now = Date.parse(wed('15:00')) - 23 * HOUR;
  await k.engine.runJobs(); await k.engine.runJobs();
  assert.equal(k.sent.filter((m) => m.subject.startsWith('Reminder')).length, 1);
});
test('emails wait in the outbox while the email service is down', async () => {
  const k = await kit();
  const b = await k.book(wed('10:00')); await k.engine.paid(k.refOf(b.payUrl), 'ch');
  k.fail.mail = true; await k.engine.runJobs(); assert.equal(k.sent.length, 0);
  k.fail.mail = false; await k.engine.runJobs(); assert.equal(k.sent.length, 1);
});
test('blocked time cannot be booked, and booked time cannot be blocked', async () => {
  const k = await kit();
  await k.engine.block(2, wed('10:00'), 60, 'Leave');
  await assert.rejects(k.book(wed('10:30')), code('taken'));
  await k.book(wed('11:00'));
  await assert.rejects(k.engine.block(2, wed('11:30'), 30, 'Leave'), code('taken'));
});
test('“anyone” picks the person with the lightest day', async () => {
  const k = await kit();
  await k.engine.block(1, wed('17:00'), 30, 'Leave');
  const first = await k.book(wed('10:00'), { staffId: 0, email: 'a@example.com' });
  const second = await k.book(wed('10:00'), { staffId: 0, email: 'b@example.com' });
  const third = k.book(wed('10:00'), { staffId: 0, email: 'c@example.com' });
  const who = async (id: string) => (await k.engine.find(id)).staff_id;
  assert.notEqual(await who(first.id), await who(second.id));
  await third.then(async (t) => assert.ok(![await who(first.id), await who(second.id)].includes(await who(t.id))), (e) => assert.equal(e.code, 'taken'));
});
test('the demo refills itself each day', async () => {
  const k = await kit({ demo: true });
  await k.engine.db.query('DELETE FROM payments'); await k.engine.db.query('DELETE FROM bookings');
  k.clock.now += 25 * HOUR;
  await k.engine.runJobs();
  assert.ok((await k.engine.db.query('SELECT 1 FROM bookings')).length > 40);
});
