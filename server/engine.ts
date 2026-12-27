import { createHmac, timingSafeEqual } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { DateTime } from 'luxon';
import type { Config } from './config.ts';
import { isTaken, type Db, type Row, type Sql } from './db.ts';
import { queueMail, type Send } from './mail.ts';
import type { PaymentProvider } from './payments.ts';
import { newRef, seed, seedSettings } from './seed.ts';
import { freeSlots } from './slots.ts';

export const HOLD_MINUTES = 10;
export const NOTICE_HOURS = 24;
const LEAD_MINUTES = 60;
const WINDOW_DAYS = 60;
const MIN = 60_000;
const HOUR = 60 * MIN;

/** An error that is safe to show to the person using the app. */
export class Problem extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const taken = () => new Problem(409, 'taken', 'Someone just took that time. Please pick another.');
const missing = () => new Problem(404, 'not_found', 'We couldn’t find that booking.');

export interface NewBooking {
  serviceId: number;
  /** 0 means anyone */
  staffId: number;
  start: string;
  name: string;
  email: string;
  phone: string;
  note: string;
  requestKey: string;
  /** What the customer was shown. If the studio has changed it since, they are asked to look again. */
  expect?: { price: number; deposit: number; minutes: number };
}
export interface Deps {
  db: Db;
  config: Config;
  provider: PaymentProvider;
  send: Send;
  now?: () => number;
}

const FULL = `SELECT b.*, coalesce(s.name, b.name) AS service, t.name AS staff, t.active AS staff_active,
  (extract(epoch FROM b.ends_at - b.starts_at) / 60)::int AS minutes, (extract(epoch FROM b.busy_until - b.ends_at) / 60)::int AS buffer, shop.name AS shop, shop.tz, shop.currency,
  EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.id AND p.status = 'paid') AS paid
  FROM bookings b JOIN staff t ON t.id = b.staff_id LEFT JOIN services s ON s.id = b.service_id CROSS JOIN shop`;

export type Engine = ReturnType<typeof createEngine>;

export function createEngine({ db, config, provider, send, now = Date.now }: Deps) {
  const bus = new EventEmitter().setMaxListeners(0);
  const changed = () => bus.emit('changed');

  // ---- links -------------------------------------------------------------
  const sign = (id: string) => createHmac('sha256', config.sessionSecret).update(`manage:${id}`).digest('base64url');
  const linkFor = (id: string) => `${config.publicUrl}/booking/${id}/${sign(id)}`;
  const checkSig = (id: string, sig: string) => {
    const [a, b] = [Buffer.from(sign(id)), Buffer.from(sig)];
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw missing();
  };

  // Bookings share this lock and the settings page takes it alone, so a service or a
  // person can't change halfway through a booking. Always taken first.
  const settled = (sql: Sql) => sql.query('SELECT 1 FROM shop FOR SHARE');

  // ---- availability ------------------------------------------------------
  async function availability(sql: Sql, q: { serviceId: number; staffId: number; from: string; days: number; ignore?: string; admin?: boolean }) {
    const [service] = await sql.query('SELECT * FROM services WHERE id = $1 AND (active OR $2)', [q.serviceId, Boolean(q.admin || q.ignore)]);
    // Someone moving a booking keeps the length and the person they booked, even if the studio has changed the service since.
    const [own] = q.ignore ? await sql.query(`${FULL} WHERE b.id = $1`, [q.ignore]) : [];
    if (service && own) Object.assign(service, { minutes: own.minutes, buffer: own.buffer });
    const [shop] = await sql.query('SELECT * FROM shop');
    if (!service || !shop) throw new Problem(404, 'no_service', 'That service isn’t available.');
    const staff = await sql.query(
      `SELECT id FROM staff t WHERE active AND ($2 = 0 OR id = $2)
         AND (id = $3 OR EXISTS (SELECT 1 FROM staff_services o WHERE o.staff_id = t.id AND o.service_id = $1)) ORDER BY 1`, [q.serviceId, q.staffId, own?.staff_id ?? 0]);
    const ids = staff.map((s) => s.id as number);
    const first = DateTime.fromISO(q.from, { zone: shop.tz }).startOf('day');
    if (!first.isValid) throw new Problem(400, 'bad_date', 'That date isn’t valid.');
    const last = first.plus({ days: q.days });
    const shifts = await sql.query('SELECT * FROM hours WHERE staff_id = ANY($1)', [ids]);
    const busy = await sql.query(
      `SELECT staff_id, starts_at, busy_until FROM bookings
       WHERE staff_id = ANY($1) AND starts_at < $3 AND busy_until > $2 AND id IS DISTINCT FROM $5::uuid
         AND (status IN ('confirmed','completed','no_show','blocked') OR (status = 'held' AND hold_until > $4))`,
      [ids, first.toJSDate(), last.plus({ hours: 12 }).toJSDate(), new Date(now()), q.ignore ?? null]);
    const latest = now() + WINDOW_DAYS * 24 * HOUR;

    const days = Array.from({ length: q.days }, (_, i) => {
      const day = first.plus({ days: i });
      const starts = new Map<number, number[]>();
      for (const id of ids) {
        const free = freeSlots({
          date: day.toISODate()!, tz: shop.tz, minutes: service.minutes, buffer: service.buffer,
          shifts: shifts.filter((s) => s.staff_id === id && s.weekday === day.weekday) as any,
          busy: busy.filter((b) => b.staff_id === id).map((b) => ({ start: +b.starts_at, end: +b.busy_until })),
          notBefore: now() + (q.admin ? 0 : LEAD_MINUTES * MIN),
        });
        for (const start of free) if (start <= latest) starts.set(start, [...(starts.get(start) ?? []), id]);
      }
      return { date: day.toISODate()!, slots: [...starts].sort((a, b) => a[0] - b[0]).map(([start, staffIds]) => ({ start: new Date(start).toISOString(), staff: staffIds })) };
    });
    return { service, shop, days };
  }

  /** The people free at an exact moment, checked against the same rules the calendar shows. */
  async function whoIsFree(sql: Sql, serviceId: number, staffId: number, start: number, ignore?: string, admin = false) {
    const [shop] = await sql.query('SELECT tz FROM shop');
    const from = DateTime.fromMillis(start, { zone: shop!.tz }).toISODate()!;
    const { service, days } = await availability(sql, { serviceId, staffId, from, days: 1, ignore, admin });
    return { service, ids: days[0]!.slots.find((s) => +new Date(s.start) === start)?.staff ?? [] };
  }

  const releaseOldHolds = (sql: Sql) =>
    sql.query(`UPDATE bookings SET status = 'expired' WHERE status = 'held' AND hold_until <= $1 RETURNING id`, [new Date(now())]);

  async function lock(sql: Sql, id: string): Promise<Row> {
    // Bookings are always locked before payments, so two changes can't wait on each other.
    const [b] = await sql.query(`${FULL} WHERE b.id = $1 FOR UPDATE OF b`, [id]);
    if (!b) throw missing();
    return b;
  }

  // ---- booking -----------------------------------------------------------
  async function book(input: NewBooking): Promise<{ id: string; sig: string; payUrl: string | null }> {
    const start = +new Date(input.start);
    const booking = await db.tx(async (sql) => {
      await settled(sql);
      const again = async () => (await sql.query('SELECT * FROM bookings WHERE request_key = $1', [input.requestKey]))[0];
      const before = await again();
      if (before) return before;
      await releaseOldHolds(sql);
      const [open] = await sql.query(`SELECT count(*)::int AS n FROM bookings WHERE status = 'held' AND email = $1`, [input.email]);
      if (!config.demo && open!.n >= 3) throw new Problem(429, 'too_many_holds', 'You already have unpaid bookings waiting. Finish or cancel one first.');

      const { service, ids } = await whoIsFree(sql, input.serviceId, input.staffId, start);
      const seen = input.expect;
      if (seen && (seen.price !== service.price || seen.deposit !== service.deposit || seen.minutes !== service.minutes)) {
        throw new Problem(409, 'changed', 'The studio just updated this service. Check the new details, then continue.');
      }
      if (!ids.length) throw taken();
      // "Anyone" goes to whoever has the lightest day.
      const load = await sql.query(
        `SELECT t.id, count(b.id)::int AS n FROM staff t LEFT JOIN bookings b ON b.staff_id = t.id AND b.starts_at BETWEEN $2 AND $3
           AND b.status IN ('held','confirmed') WHERE t.id = ANY($1) GROUP BY t.id ORDER BY n, t.id`,
        [ids, new Date(start - 12 * HOUR), new Date(start + 12 * HOUR)]);
      const end = start + service.minutes * MIN;
      const free = service.deposit === 0;
      for (const person of load) {
        // Everything above is a courtesy check. This insert is what decides: if another
        // request got the time first, Postgres returns no row and we try the next person.
        const [row] = await sql.query(
          `INSERT INTO bookings (ref,staff_id,service_id,status,starts_at,ends_at,busy_until,hold_until,name,email,phone,note,price,deposit,request_key,created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) ON CONFLICT DO NOTHING RETURNING *`,
          [newRef(), person.id, service.id, free ? 'confirmed' : 'held', new Date(start), new Date(end), new Date(end + service.buffer * MIN),
            free ? null : new Date(now() + HOLD_MINUTES * MIN), input.name, input.email, input.phone, input.note, service.price, service.deposit, input.requestKey, new Date(now())]);
        if (row) {
          if (free) await queueMail(sql, 'confirmed', await lock(sql, row.id), linkFor(row.id));
          return row;
        }
        const mine = await again();
        if (mine) return mine;
      }
      throw taken();
    });
    changed();
    const sig = sign(booking.id);
    if (booking.status !== 'held') return { id: booking.id, sig, payUrl: null };
    return { id: booking.id, sig, payUrl: await checkoutFor(booking.id) };
  }

  async function checkoutFor(id: string): Promise<string> {
    const find = async () => (await db.query(`SELECT url FROM payments WHERE booking_id = $1 AND status = 'pending'`, [id]))[0]?.url;
    const existing = await find();
    if (existing) return existing;
    const [b] = await db.query(`${FULL} WHERE b.id = $1`, [id]);
    try {
      const { ref, url } = await provider.createCheckout({
        bookingId: id, amount: b!.deposit, currency: b!.currency, returnUrl: linkFor(id), description: `Deposit: ${b!.service} at ${b!.shop}`,
      });
      await db.query(
        `INSERT INTO payments (booking_id,provider,provider_ref,url,amount,status) VALUES ($1,$2,$3,$4,$5,'pending') ON CONFLICT (provider_ref) DO NOTHING`,
        [id, provider.name, ref, url, b!.deposit]);
      return url;
    } catch (e) {
      console.error('Checkout failed:', (e as Error).message);
      await db.query(`UPDATE bookings SET status = 'expired' WHERE id = $1 AND status = 'held'`, [id]);
      changed();
      throw new Problem(502, 'payment_down', 'The payment page isn’t responding, so nothing was booked or charged. Please try again.');
    }
  }

  /**
   * Called when a payment succeeds. The same event can arrive twice, late, or after
   * the customer cancelled, so every case ends in exactly one booking or one refund.
   */
  async function paid(providerRef: string, chargeRef: string | null, eventId?: string): Promise<'confirmed' | 'refunded' | 'ignored'> {
    const outcome = await db.tx(async (sql) => {
      await settled(sql);
      if (eventId) {
        const fresh = await sql.query('INSERT INTO webhook_events (id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id', [eventId]);
        if (!fresh.length) return 'ignored' as const;
      }
      const [found] = await sql.query('SELECT booking_id FROM payments WHERE provider_ref = $1', [providerRef]);
      if (!found) throw new Problem(404, 'no_payment', 'Unknown payment.');
      const b = await lock(sql, found.booking_id);
      const [p] = await sql.query('SELECT * FROM payments WHERE provider_ref = $1 FOR UPDATE', [providerRef]);
      if (!['pending', 'void'].includes(p!.status)) return 'ignored' as const;

      let won = false;
      if (b.status === 'held' || (b.status === 'expired' && +b.starts_at > now() && b.staff_active)) {
        // Paid after the hold ran out: take the slot back if nobody else has it.
        await sql.query('SAVEPOINT retake');
        try {
          await sql.query(`UPDATE bookings SET status = 'expired' WHERE staff_id = $1 AND status = 'held' AND hold_until <= $2 AND id <> $3`, [b.staff_id, new Date(now()), b.id]);
          await sql.query(`UPDATE bookings SET status = 'confirmed', hold_until = NULL WHERE id = $1`, [b.id]);
          won = true;
        } catch (e) {
          if (!isTaken(e)) throw e;
          await sql.query('ROLLBACK TO SAVEPOINT retake');
        }
      }
      await sql.query('UPDATE payments SET status = $2, charge_ref = $3, paid_at = $4 WHERE id = $1', [p!.id, won ? 'paid' : 'refund_due', chargeRef, new Date(now())]);
      if (won) await queueMail(sql, 'confirmed', b, linkFor(b.id));
      else if (b.status === 'expired') await queueMail(sql, 'slot_lost', b, config.publicUrl);
      return won ? ('confirmed' as const) : ('refunded' as const);
    });
    if (outcome !== 'ignored') changed();
    if (outcome === 'refunded') await refunds();
    return outcome;
  }

  async function cancel(id: string, by: 'customer' | 'shop') {
    await db.tx(async (sql) => {
      const b = await lock(sql, id);
      if (!['held', 'confirmed'].includes(b.status)) throw new Problem(409, 'not_active', 'This booking can’t be cancelled any more.');
      if (by === 'customer' && +b.starts_at <= now()) throw new Problem(409, 'started', 'This appointment has already started.');
      const refund = by === 'shop' || +b.starts_at - now() >= NOTICE_HOURS * HOUR;
      await sql.query(`UPDATE bookings SET status = 'cancelled', hold_until = NULL WHERE id = $1`, [id]);
      if (refund) await sql.query(`UPDATE payments SET status = 'refund_due' WHERE booking_id = $1 AND status = 'paid'`, [id]);
      if (b.status === 'confirmed') await queueMail(sql, 'cancelled', b, config.publicUrl, refund && b.paid);
    });
    changed();
    await closeCheckouts();
    await refunds();
  }

  async function move(id: string, startIso: string, by: 'customer' | 'shop', staffId?: number) {
    const start = +new Date(startIso);
    try {
      await db.tx(async (sql) => {
        await settled(sql);
        const b = await lock(sql, id);
        if (b.status !== 'confirmed') throw new Problem(409, 'not_active', 'Only confirmed bookings can be moved.');
        if (by === 'customer' && +b.starts_at - now() < NOTICE_HOURS * HOUR) {
          throw new Problem(409, 'too_late', `Bookings can be moved up to ${NOTICE_HOURS} hours before they start.`);
        }
        await releaseOldHolds(sql);
        const to = staffId ?? b.staff_id;
        const { ids } = await whoIsFree(sql, b.service_id, to, start, id, by === 'shop');
        if (!ids.length) throw by === 'shop' ? new Problem(409, 'taken', 'That time isn’t free, or this person doesn’t offer the service then.') : taken();
        const end = start + b.minutes * MIN;
        await sql.query('UPDATE bookings SET staff_id = $2, starts_at = $3, ends_at = $4, busy_until = $5 WHERE id = $1',
          [id, to, new Date(start), new Date(end), new Date(end + b.buffer * MIN)]);
        await queueMail(sql, 'moved', await lock(sql, id), linkFor(id));
      });
    } catch (e) {
      if (isTaken(e)) throw taken();
      throw e;
    }
    changed();
  }

  async function finish(id: string, status: 'completed' | 'no_show') {
    await db.tx(async (sql) => {
      const b = await lock(sql, id);
      if (!['confirmed', 'completed', 'no_show'].includes(b.status)) throw new Problem(409, 'not_active', 'This booking isn’t active.');
      if (+b.starts_at > now()) throw new Problem(409, 'not_started', 'This appointment hasn’t started yet.');
      await sql.query('UPDATE bookings SET status = $2 WHERE id = $1', [id, status]);
    });
    changed();
  }

  async function block(staffId: number, startIso: string, minutes: number, reason: string) {
    const start = +new Date(startIso);
    const rows = await db.tx(async (sql) => {
      await settled(sql);
      await releaseOldHolds(sql);
      const [person] = await sql.query('SELECT id FROM staff WHERE id = $1 AND active', [staffId]);
      if (!person) throw new Problem(404, 'no_staff', 'That person isn’t on the team.');
      const end = new Date(start + minutes * MIN);
      return sql.query(
        `INSERT INTO bookings (ref,staff_id,status,starts_at,ends_at,busy_until,name) VALUES ($1,$2,'blocked',$3,$4,$4,$5) ON CONFLICT DO NOTHING RETURNING id`,
        [newRef(), staffId, new Date(start), end, reason]);
    });
    if (!rows.length) throw new Problem(409, 'taken', 'There’s already something booked in that time.');
    changed();
  }

  async function unblock(id: string) {
    const rows = await db.query(`DELETE FROM bookings WHERE id = $1 AND status = 'blocked' RETURNING id`, [id]);
    if (!rows.length) throw missing();
    changed();
  }

  // ---- background work ---------------------------------------------------
  async function refunds() {
    const due = await db.query(`SELECT * FROM payments WHERE status = 'refund_due' ORDER BY paid_at LIMIT 20`);
    for (const p of due) {
      try {
        if (p.provider === provider.name && p.charge_ref) await provider.refund(p.charge_ref, p.id);
        else if (p.provider === 'stripe') throw new Error('no charge to refund');
        await db.query(`UPDATE payments SET status = 'refunded' WHERE id = $1 AND status = 'refund_due'`, [p.id]);
      } catch (e) {
        console.error(`Refund ${p.id} will be retried:`, (e as Error).message);
      }
    }
  }

  async function closeCheckouts() {
    const open = await db.query(
      `SELECT p.* FROM payments p JOIN bookings b ON b.id = p.booking_id WHERE p.status = 'pending' AND b.status IN ('expired','cancelled') LIMIT 20`);
    for (const p of open) {
      // If it was paid a moment ago, closing fails and the payment event sorts it out.
      if (p.provider === provider.name) await provider.expire(p.provider_ref).catch(() => {});
      await db.query(`UPDATE payments SET status = 'void' WHERE id = $1 AND status = 'pending'`, [p.id]);
    }
  }

  async function reminders() {
    await db.tx(async (sql) => {
      const due = await sql.query(
        `UPDATE bookings SET reminded_for = starts_at WHERE status = 'confirmed' AND starts_at > $1 AND starts_at <= $2
           AND reminded_for IS DISTINCT FROM starts_at AND created_at < starts_at - interval '24 hours' RETURNING id`,
        [new Date(now()), new Date(now() + 24 * HOUR)]);
      for (const { id } of due) await queueMail(sql, 'reminder', await lock(sql, id), linkFor(id));
    });
  }

  async function deliverMail() {
    for (let i = 0; i < 25; i++) {
      const more = await db.tx(async (sql) => {
        const [m] = await sql.query('SELECT * FROM emails WHERE sent_at IS NULL AND tries < 5 ORDER BY tries, id LIMIT 1 FOR UPDATE SKIP LOCKED');
        if (!m) return false;
        try {
          await send({ to: m.to_address, subject: m.subject, body: m.body });
          await sql.query('UPDATE emails SET sent_at = $2, tries = tries + 1 WHERE id = $1', [m.id, new Date(now())]);
          return true;
        } catch (e) {
          console.error(`Email ${m.id} will be retried:`, (e as Error).message);
          await sql.query('UPDATE emails SET tries = tries + 1 WHERE id = $1', [m.id]);
          return false;
        }
      });
      if (!more) return;
    }
  }

  async function setUp() {
    const [shop] = await db.query('SELECT seeded_at, settings_at FROM shop');
    const stale = config.demo && shop && now() - +shop.seeded_at > 24 * HOUR;
    if (!shop || stale) {
      await db.tx((sql) => seed(sql, now(), config.demo));
      bus.emit('changed', 'settings');
    } else if (config.demo && shop.settings_at && now() - +shop.settings_at > HOUR) {
      // One visitor's experiments shouldn't be the next visitor's first impression.
      await db.tx(async (sql) => {
        await sql.query('SELECT 1 FROM shop FOR UPDATE');
        await seedSettings(sql);
      });
      bus.emit('changed', 'settings');
    }
  }

  let running: Promise<void> | null = null;
  /** Everything that happens on a timer. Safe to call at any moment, from anywhere. */
  function runJobs(): Promise<void> {
    running ??= (async () => {
      try {
        await setUp();
        if ((await releaseOldHolds(db)).length) changed();
        await closeCheckouts();
        await refunds();
        await reminders();
        await deliverMail();
      } finally {
        running = null;
      }
    })();
    return running;
  }

  return {
    db, config, bus, now, sign, linkFor, checkSig, book, paid, cancel, move, finish, block, unblock, runJobs, setUp, deliverMail,
    slots: (q: { serviceId: number; staffId: number; from: string; days: number; ignore?: string; admin?: boolean }) => availability(db, q),
    find: async (id: string) => (await db.query(`${FULL} WHERE b.id = $1`, [id]))[0] ?? (() => { throw missing(); })(),
  };
}
