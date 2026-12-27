import express, { type Request } from 'express';
import { DateTime } from 'luxon';
import { z } from 'zod';
import type { Row, Sql } from './db.ts';
import { Problem, type Engine } from './engine.ts';
import { ideas, seedSettings } from './seed.ts';

const ids = z.array(z.number().int().positive()).max(60).transform((list) => [...new Set(list)]);
const money = z.number('Write this as a number, like 900.').int().min(0, 'This can’t be less than zero.').max(100_000_000, 'That’s more than this can hold.');
const serviceForm = z.object({
  name: z.string().trim().min(1, 'Give the service a name.').max(60, 'Keep the name under 60 letters.'),
  about: z.string().trim().max(120, 'Keep the description under 120 letters.').default(''),
  minutes: z.number().int().min(5).max(480),
  buffer: z.number().int().min(0).max(120),
  price: money, deposit: money, staff: ids,
}).refine((s) => s.deposit <= s.price, { path: ['deposit'], message: 'The deposit can’t be more than the price.' });
const personForm = z.object({
  name: z.string().trim().min(1, 'Add their name.').max(40, 'Keep the name under 40 letters.'),
  title: z.string().trim().max(40, 'Keep the role under 40 letters.').default(''),
  services: ids,
});
const quarter = z.number().int().min(0).max(1440).multipleOf(15);
const hoursForm = z.object({ hours: z.array(z.object({ weekday: z.number().int().min(1).max(7), opens: quarter, closes: quarter })).max(28) }).superRefine(({ hours }, ctx) => {
  const sorted = hours.toSorted((a, b) => a.weekday - b.weekday || a.opens - b.opens);
  const wrong = sorted.some((h, i) => h.closes <= h.opens || (sorted[i + 1]?.weekday === h.weekday && sorted[i + 1]!.opens < h.closes));
  if (wrong) ctx.addIssue({ code: 'custom', path: ['hours'], message: 'Each stretch of hours has to end after it starts, without overlapping the next.' });
});
type ServiceForm = z.output<typeof serviceForm>;
type PersonForm = z.output<typeof personForm>;

const UPCOMING = `(status = 'confirmed' OR (status = 'held' AND hold_until > $1)) AND ends_at > $1`;

/**
 * Lets the owner change services, the team and their hours.
 * Bookings carry their own price, length and person, so a change here only affects new ones.
 */
export function settingsRoutes({ db, bus, now, config }: Engine) {
  const at = () => new Date(now());

  async function read() {
    const [[shop], services, staff, offers, hours, upcoming] = await Promise.all([
      db.query('SELECT tz FROM shop'),
      db.query('SELECT id, name, about, minutes, buffer, price, deposit, active FROM services ORDER BY id'),
      db.query('SELECT id, name, title, active FROM staff ORDER BY id'),
      db.query('SELECT staff_id, service_id FROM staff_services ORDER BY 1, 2'),
      db.query('SELECT staff_id, weekday, opens, closes FROM hours ORDER BY weekday, opens'),
      db.query(`SELECT id, name, status, staff_id, service_id, starts_at, ends_at FROM bookings WHERE ${UPCOMING} ORDER BY starts_at`, [at()]),
    ]);
    const fits = (b: Row) => {
      const start = DateTime.fromJSDate(b.starts_at, { zone: shop!.tz });
      const opens = start.hour * 60 + start.minute;
      const closes = opens + (+b.ends_at - +b.starts_at) / 60_000;
      return hours.some((h) => h.staff_id === b.staff_id && h.weekday === start.weekday && h.opens <= opens && h.closes >= closes);
    };
    const brief = (b: Row) => ({ id: b.id, name: b.name, startsAt: b.starts_at });
    return {
      services: services.map((s) => ({
        ...s, staff: offers.filter((o) => o.service_id === s.id).map((o) => o.staff_id), upcoming: upcoming.filter((b) => b.service_id === s.id).length,
      })),
      staff: staff.map((s) => {
        const mine = upcoming.filter((b) => b.staff_id === s.id);
        return {
          ...s, services: offers.filter((o) => o.staff_id === s.id).map((o) => o.service_id),
          hours: hours.filter((h) => h.staff_id === s.id).map(({ weekday, opens, closes }) => ({ weekday, opens, closes })),
          upcoming: mine.length, next: mine[0] ? brief(mine[0]) : null,
          outside: s.active ? mine.filter((b) => b.status === 'confirmed' && !fits(b)).map(brief) : [],
        };
      }),
      ideas: config.demo ? ideas : null,
    };
  }

  /** Runs one change with bookings held back, tells every open page, and returns the new settings. */
  async function change(work: (sql: Sql) => Promise<number | void>, touched = true) {
    const id = await db.tx(async (sql) => {
      await sql.query('SELECT 1 FROM shop FOR UPDATE');
      const result = await work(sql);
      if (touched) await sql.query('UPDATE shop SET settings_at = $1', [at()]);
      return result;
    });
    bus.emit('changed', 'settings');
    return { ...(await read()), id: id ?? null };
  }

  const gone = (what: string) => new Problem(404, 'not_found', `That ${what} isn’t here any more.`);
  const badName = () => new Problem(400, 'invalid', 'In the demo, choose a name from the list.');
  async function unique(sql: Sql, table: 'services' | 'staff', name: string, id: number) {
    const [same] = await sql.query(`SELECT 1 FROM ${table} WHERE active AND lower(name) = lower($1) AND id <> $2`, [name, id]);
    if (same) throw new Problem(409, 'name_used', `There’s already ${table === 'staff' ? 'someone' : 'a service'} called ${name}.`);
  }
  async function room(sql: Sql, table: 'services' | 'staff', most: number) {
    const [{ n }] = (await sql.query(`SELECT count(*)::int AS n FROM ${table} WHERE active`)) as [Row];
    if (n >= most) throw new Problem(409, 'full', `You can have up to ${most} at once. Remove one first.`);
  }
  const newId = async (sql: Sql) => Number((await sql.query(`SELECT nextval('catalogue_ids') AS id`))[0]!.id);

  // ---- services ----------------------------------------------------------
  const saveService = (form: ServiceForm, existing?: number) => change(async (sql) => {
    if (config.demo) {
      const idea = ideas.services.find((i) => i.name === form.name);
      if (!idea) throw badName();
      form.about = idea.about;
    }
    if (!existing) await room(sql, 'services', 40);
    const id = existing ?? (await newId(sql));
    await unique(sql, 'services', form.name, id);
    const values = [id, form.name, form.about, form.minutes, form.buffer, form.price, form.deposit];
    const rows = await sql.query(existing
      ? 'UPDATE services SET name = $2, about = $3, minutes = $4, buffer = $5, price = $6, deposit = $7 WHERE id = $1 AND active RETURNING id'
      : 'INSERT INTO services (id, name, about, minutes, buffer, price, deposit) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', values);
    if (!rows.length) throw gone('service');
    // Links to people who have left are kept, in case they come back.
    await sql.query('DELETE FROM staff_services WHERE service_id = $1 AND staff_id IN (SELECT id FROM staff WHERE active)', [id]);
    await sql.query('INSERT INTO staff_services (staff_id, service_id) SELECT id, $1 FROM staff WHERE active AND id = ANY($2)', [id, form.staff]);
    return id;
  });

  const savePerson = (form: PersonForm, existing?: number) => change(async (sql) => {
    if (config.demo && (!ideas.people.includes(form.name) || !ideas.titles.includes(form.title))) throw badName();
    if (!existing) await room(sql, 'staff', 12);
    const id = existing ?? (await newId(sql));
    await unique(sql, 'staff', form.name, id);
    const rows = await sql.query(existing
      ? 'UPDATE staff SET name = $2, title = $3 WHERE id = $1 AND active RETURNING id'
      : 'INSERT INTO staff (id, name, title) VALUES ($1,$2,$3) RETURNING id', [id, form.name, form.title]);
    if (!rows.length) throw gone('person');
    await sql.query('DELETE FROM staff_services WHERE staff_id = $1 AND service_id IN (SELECT id FROM services WHERE active)', [id]);
    await sql.query('INSERT INTO staff_services (staff_id, service_id) SELECT $1, id FROM services WHERE active AND id = ANY($2)', [id, form.services]);
    return id;
  });

  const saveHours = (id: number, hours: z.output<typeof hoursForm>['hours']) => change(async (sql) => {
    const [person] = await sql.query('SELECT id FROM staff WHERE id = $1 AND active', [id]);
    if (!person) throw gone('person');
    await sql.query('DELETE FROM hours WHERE staff_id = $1', [id]);
    for (const h of hours) await sql.query('INSERT INTO hours (staff_id, weekday, opens, closes) VALUES ($1,$2,$3,$4)', [id, h.weekday, h.opens, h.closes]);
  });

  /** Anything with a history is put away rather than deleted, so old bookings still make sense. */
  const remove = (table: 'services' | 'staff', id: number) => change(async (sql) => {
    const active = await sql.query(`SELECT id, name FROM ${table} WHERE active`);
    const it = active.find((x) => x.id === id);
    const [what, column] = table === 'staff' ? ['person', 'staff_id'] : ['service', 'service_id'];
    if (!it) throw gone(what!);
    if (active.length === 1) throw new Problem(409, 'last', `This is the only ${what} left. Add another before removing it.`);
    if (table === 'staff') {
      const [{ n }] = (await sql.query(`SELECT count(*)::int AS n FROM bookings WHERE staff_id = $2 AND ${UPCOMING}`, [at(), id])) as [Row];
      if (n) throw new Problem(409, 'has_bookings', `${it.name} still has ${n} upcoming ${n === 1 ? 'booking' : 'bookings'}. Move or cancel ${n === 1 ? 'it' : 'them'} first.`);
      await sql.query(`DELETE FROM bookings WHERE staff_id = $1 AND status = 'blocked' AND ends_at > $2`, [id, at()]);
    }
    const [used] = await sql.query(`SELECT 1 FROM bookings WHERE ${column} = $1 LIMIT 1`, [id]);
    await sql.query(used ? `UPDATE ${table} SET active = false WHERE id = $1` : `DELETE FROM ${table} WHERE id = $1`, [id]);
  });

  const restore = (table: 'services' | 'staff', id: number) => change(async (sql) => {
    const [it] = await sql.query(`SELECT name FROM ${table} WHERE id = $1 AND NOT active`, [id]);
    if (!it) throw gone(table === 'staff' ? 'person' : 'service');
    await room(sql, table, table === 'staff' ? 12 : 40);
    await unique(sql, table, it.name, id);
    await sql.query(`UPDATE ${table} SET active = true WHERE id = $1`, [id]);
    return id;
  });

  // ---- routes ------------------------------------------------------------
  const routes = express.Router();
  const idOf = (req: Request) => z.coerce.number().int().positive().max(1e6).parse(req.params.id);
  routes.get('/settings', async (_req, res) => void res.json(await read()));
  routes.post('/settings/reset', async (_req, res) => {
    if (!config.demo) throw new Problem(404, 'not_found', 'Not found.');
    res.json(await change((sql) => seedSettings(sql), false));
  });
  routes.post('/services', async (req, res) => void res.status(201).json(await saveService(serviceForm.parse(req.body))));
  routes.put('/services/:id', async (req, res) => void res.json(await saveService(serviceForm.parse(req.body), idOf(req))));
  routes.post('/staff', async (req, res) => void res.status(201).json(await savePerson(personForm.parse(req.body))));
  routes.put('/staff/:id', async (req, res) => void res.json(await savePerson(personForm.parse(req.body), idOf(req))));
  routes.put('/staff/:id/hours', async (req, res) => void res.json(await saveHours(idOf(req), hoursForm.parse(req.body).hours)));
  for (const table of ['services', 'staff'] as const) {
    routes.delete(`/${table}/:id`, async (req, res) => void res.json(await remove(table, idOf(req))));
    routes.post(`/${table}/:id/restore`, async (req, res) => void res.json(await restore(table, idOf(req))));
  }
  return routes;
}
