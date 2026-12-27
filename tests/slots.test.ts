import assert from 'node:assert/strict';
import { test } from 'node:test';
import { freeSlots } from '../server/slots.ts';

const base = { date: '2027-01-06', tz: 'Asia/Kolkata', shifts: [{ opens: 600, closes: 720 }], busy: [], minutes: 45, buffer: 15, notBefore: 0 };
const at = (t: string, tz = '+05:30', d = '2027-01-06') => Date.parse(`${d}T${t}:00${tz}`);
const clock = (ms: number, tz: string) => new Date(ms).toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' });

test('slots fill the shift and the last one finishes by closing time', () => {
  const got = freeSlots(base).map((t) => clock(t, base.tz));
  assert.deepEqual(got, ['10:00', '10:15', '10:30', '10:45', '11:00', '11:15']);
});
test('clean-up time is kept free before the next booking', () => {
  const got = freeSlots({ ...base, busy: [{ start: at('11:00'), end: at('12:00') }] }).map((t) => clock(t, base.tz));
  assert.deepEqual(got, ['10:00']);
});
test('back-to-back bookings are allowed', () => {
  assert.ok(freeSlots({ ...base, busy: [{ start: at('10:00'), end: at('11:00') }] }).includes(at('11:00')));
});
test('nothing is offered in the past', () => {
  assert.equal(freeSlots({ ...base, notBefore: at('11:01') })[0], at('11:15'));
});
test('when clocks go forward, the hour that never happens is not offered', () => {
  const got = freeSlots({ ...base, date: '2027-03-28', tz: 'Europe/London', shifts: [{ opens: 0, closes: 240 }], minutes: 30, step: 30 }).map((t) => clock(t, 'Europe/London'));
  assert.deepEqual(got, ['00:00', '00:30', '02:00', '02:30', '03:00', '03:30']);
});
test('when clocks go back, no time is offered twice', () => {
  const got = freeSlots({ ...base, date: '2027-10-31', tz: 'Europe/London', shifts: [{ opens: 0, closes: 240 }], minutes: 30, step: 30 });
  assert.equal(new Set(got.map((t) => clock(t, 'Europe/London'))).size, got.length);
});
test('a shift can end at midnight', () => {
  assert.equal(freeSlots({ ...base, shifts: [{ opens: 1380, closes: 1440 }], minutes: 60 }).length, 1);
});
test('a nonsense date gives nothing', () => assert.deepEqual(freeSlots({ ...base, date: '2027-02-31' }), []));
