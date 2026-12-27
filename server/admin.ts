import { DateTime } from 'luxon';
import type { Db } from './db.ts';

/** Everything the calendar and the figures above it need for one week. */
export async function week(db: Db, from: string, now: number) {
  const [shop] = await db.query('SELECT name, tz, currency FROM shop');
  const start = DateTime.fromISO(from, { zone: shop!.tz }).startOf('week');
  const end = start.plus({ weeks: 1 });
  const [bookings, staff, hours, [rates]] = await Promise.all([
    db.query(
      `SELECT b.id, b.ref, b.staff_id AS "staffId", b.service_id AS "serviceId", b.status, b.starts_at AS "startsAt", b.ends_at AS "endsAt", b.busy_until AS "busyUntil",
         b.name, b.email, b.phone, b.note, b.price, b.deposit, coalesce(s.name, b.name) AS service,
         (SELECT status FROM payments p WHERE p.booking_id = b.id ORDER BY created_at DESC LIMIT 1) AS payment
       FROM bookings b LEFT JOIN services s ON s.id = b.service_id
       WHERE b.starts_at >= $1 AND b.starts_at < $2 AND b.status NOT IN ('cancelled','expired') AND (b.status <> 'held' OR b.hold_until > $3)
       ORDER BY b.starts_at`, [start.toJSDate(), end.toJSDate(), new Date(now)]),
    db.query(
      `SELECT id, name, title, active FROM staff t WHERE active
         OR EXISTS (SELECT 1 FROM bookings b WHERE b.staff_id = t.id AND b.starts_at >= $1 AND b.starts_at < $2 AND b.status NOT IN ('cancelled','expired','held')) ORDER BY id`,
      [start.toJSDate(), end.toJSDate()]),
    db.query('SELECT staff_id AS "staffId", weekday, opens, closes FROM hours WHERE staff_id IN (SELECT id FROM staff WHERE active) ORDER BY weekday, opens'),
    db.query(
      `SELECT count(*) FILTER (WHERE status = 'no_show')::int AS missed, count(*)::int AS total FROM bookings
       WHERE status IN ('completed','no_show') AND starts_at > $1 AND starts_at <= $2`, [new Date(now - 30 * 86_400_000), new Date(now)]),
  ]);
  const real = bookings.filter((b) => ['confirmed', 'completed', 'no_show'].includes(b.status));
  const minutes = (list: typeof real) => list.reduce((sum, b) => sum + (+b.endsAt - +b.startsAt) / 60_000, 0);
  return {
    shop, start: start.toISODate(), bookings, staff, hours,
    figures: {
      appointments: real.length,
      value: real.filter((b) => b.status !== 'no_show').reduce((sum, b) => sum + b.price, 0),
      deposits: real.filter((b) => b.payment === 'paid').reduce((sum, b) => sum + b.deposit, 0),
      missed: rates!.missed as number,
      finished: rates!.total as number,
      byStaff: staff.map((s) => ({
        id: s.id, booked: minutes(real.filter((b) => b.staffId === s.id)),
        open: hours.filter((h) => h.staffId === s.id).reduce((sum, h) => sum + h.closes - h.opens, 0),
      })),
    },
  };
}
