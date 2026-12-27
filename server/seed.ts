import { randomBytes } from 'node:crypto';
import { DateTime } from 'luxon';
import type { Sql } from './db.ts';

export const TZ = 'Asia/Kolkata';
const services = [
  [1, 'Haircut and finish', 'Consultation, wash, cut and blow-dry.', 45, 15, 90000, 20000],
  [2, 'Beard trim', 'Shape, trim and hot towel.', 30, 0, 40000, 10000],
  [3, 'Colour and gloss', 'All-over colour with a gloss finish.', 120, 15, 350000, 80000],
  [4, 'Scalp treatment', 'Massage, mask and steam for a dry or tired scalp.', 60, 15, 160000, 40000],
  [5, 'Kids’ cut', 'For under 12s. Patience included.', 30, 0, 50000, 10000],
];
const staff: [number, string, string, number[], number[]][] = [
  [1, 'Asha', 'Colour specialist', [1, 3, 4, 5], [2, 3, 4, 5, 6]],
  [2, 'Dev', 'Barber', [1, 2, 5], [1, 2, 3, 5, 6]],
  [3, 'Mira', 'Senior stylist', [1, 3, 4], [1, 2, 4, 5, 6, 7]],
];
export const people = ['Ishaan Rao', 'Leela Nair', 'Tom Baker', 'Farah Khan', 'Nikhil Sen', 'Grace Lim', 'Omar Aziz', 'Pooja Iyer', 'Ben Carter', 'Sana Mirza', 'Rohan Das', 'Elena Costa'];

/**
 * In the public demo everyone shares one studio, so nothing typed by a visitor is stored.
 * New names come from this list instead.
 */
export const ideas = {
  services: [
    ...services.map((s) => ({ name: s[1] as string, about: s[2] as string })),
    { name: 'Blow-dry and style', about: 'A wash, a blow-dry and a style that holds.' },
    { name: 'Root touch-up', about: 'Fresh colour where it has grown out.' },
    { name: 'Head massage', about: 'Warm oil and a slow half hour.' },
    { name: 'Fringe trim', about: 'A quick tidy between cuts.' },
    { name: 'Bridal hair', about: 'A trial first, then the day itself.' },
  ],
  people: [...staff.map((s) => s[1]), 'Kabir', 'Noor', 'Elise', 'Samuel'],
  titles: ['Stylist', 'Senior stylist', 'Colour specialist', 'Barber', 'Trainee'],
};

/** Puts the sample services, team and hours back. Bookings are kept. */
export async function seedSettings(sql: Sql): Promise<void> {
  await sql.query('DELETE FROM staff_services');
  await sql.query('DELETE FROM hours');
  await sql.query('DELETE FROM services s WHERE id > $1 AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.service_id = s.id)', [services.length]);
  await sql.query('DELETE FROM staff s WHERE id > $1 AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.staff_id = s.id)', [staff.length]);
  await sql.query('UPDATE services SET active = false');
  await sql.query('UPDATE staff SET active = false');
  for (const s of services) {
    await sql.query(
      `INSERT INTO services (id,name,about,minutes,buffer,price,deposit) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (id) DO UPDATE SET name = $2, about = $3, minutes = $4, buffer = $5, price = $6, deposit = $7, active = true`, s);
  }
  for (const [id, name, title, does, days] of staff) {
    await sql.query('INSERT INTO staff (id,name,title) VALUES ($1,$2,$3) ON CONFLICT (id) DO UPDATE SET name = $2, title = $3, active = true', [id, name, title]);
    for (const s of does) await sql.query('INSERT INTO staff_services VALUES ($1,$2)', [id, s]);
    for (const d of days) {
      await sql.query('INSERT INTO hours VALUES ($1,$2,600,810)', [id, d]);
      await sql.query('INSERT INTO hours VALUES ($1,$2,855,1140)', [id, d]);
    }
  }
  await sql.query('UPDATE shop SET settings_at = NULL');
}

/** Fills an empty shop with sample staff, services and (for the demo) a fortnight of bookings. */
export async function seed(sql: Sql, now = Date.now(), withBookings = true): Promise<void> {
  for (const table of ['emails', 'payments', 'bookings', 'staff_services', 'hours', 'services', 'staff', 'shop']) await sql.query(`DELETE FROM ${table}`);
  await sql.query(`INSERT INTO shop (name, tz, currency, seeded_at) VALUES ('Marigold Hair Studio', $1, 'INR', $2)`, [TZ, new Date(now)]);
  await seedSettings(sql);

  if (!withBookings) return;

  // A fixed pattern, so the demo looks the same after every reset.
  const today = DateTime.fromMillis(now, { zone: TZ }).startOf('day');
  let n = 0;
  for (let offset = -7; offset <= 6; offset++) {
    const day = today.plus({ days: offset });
    for (const [id, , , does, days] of staff) {
      if (!days.includes(day.weekday)) continue;
      const starts = [600 + 15 * ((n + id) % 3), 855 + 15 * (n % 2), 960, 1050];
      for (const [i, at] of starts.entries()) {
        n++;
        if ((n * 7 + id) % 10 > (offset <= 0 ? 7 : 6)) continue;
        const short = i === 0 ? does : does.filter((d) => (services[d - 1]![3] as number) <= 60);
        const service = services[short[n % short.length]! - 1]!;
        const start = day.set({ hour: Math.floor(at / 60), minute: at % 60 });
        const end = start.plus({ minutes: service[3] as number });
        const past = end.toMillis() < now;
        const status = past ? (n % 11 === 0 ? 'no_show' : 'completed') : 'confirmed';
        const name = people[n % people.length]!;
        const [row] = await sql.query(
          `INSERT INTO bookings (ref,staff_id,service_id,status,starts_at,ends_at,busy_until,name,email,phone,price,deposit,created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
          [newRef(), id, service[0], status, start.toJSDate(), end.toJSDate(), end.plus({ minutes: service[4] as number }).toJSDate(), name,
            `${name.split(' ')[0]!.toLowerCase()}@example.com`, `555 01${String(n % 90 + 10)}`, service[5], service[6], start.minus({ days: 5 }).toJSDate()],
        );
        await sql.query(
          `INSERT INTO payments (booking_id,provider,provider_ref,url,amount,status,created_at,paid_at) VALUES ($1,'demo',$2,'',$3,'paid',$4,$4)`,
          [row!.id, `seed_${randomBytes(8).toString('hex')}`, service[6], start.minus({ days: 5 }).toJSDate()],
        );
      }
    }
  }
}

/** Short code people can read out loud: no 0/O or 1/I. */
export function newRef(): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return [...randomBytes(6)].map((b) => letters[b % 32]).join('');
}
