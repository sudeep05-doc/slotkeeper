import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { DateTime } from 'luxon';
import type Stripe from 'stripe';
import { z } from 'zod';
import { week } from './admin.ts';
import { createAuth } from './auth.ts';
import { HOLD_MINUTES, NOTICE_HOURS, Problem, type Engine } from './engine.ts';
import { people } from './seed.ts';
import { settingsRoutes } from './settings.ts';

const uuid = z.uuid();
const id = z.coerce.number().int().positive().max(1e6);
const anyone = z.coerce.number().int().min(0).max(1e6);
const date = z.iso.date();
const moment = z.iso.datetime({ offset: true });
const slotQuery = z.object({ service: id, staff: anyone.default(0), from: date, days: z.coerce.number().int().min(1).max(14).default(14) });
const newBooking = z.object({
  serviceId: id, staffId: anyone, start: moment, requestKey: z.string().min(16).max(64),
  name: z.string().trim().min(1, 'Add your name.').max(80),
  email: z.email('Check your email address.').max(160).transform((e) => e.toLowerCase()),
  phone: z.string().trim().max(30).default(''),
  note: z.string().trim().max(400).default(''),
  expect: z.object({ price: z.number().int(), deposit: z.number().int(), minutes: z.number().int() }).optional(),
});
const REASONS = ['Lunch', 'Training', 'Leave', 'Personal'] as const;

export function createApp(engine: Engine, stripe?: Stripe, options: { limits?: boolean; dist?: string } = {}) {
  const { db, config } = engine;
  const auth = createAuth(config);
  const app = express();
  app.set('trust proxy', config.production ? 1 : false);
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: { directives: { 'style-src': ["'self'", "'unsafe-inline'"], 'upgrade-insecure-requests': config.production ? [] : null } } }));

  const limit = (perMinute: number) =>
    options.limits === false ? (_: Request, __: Response, next: NextFunction) => next()
      : rateLimit({ windowMs: 60_000, limit: perMinute, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Too many requests. Please wait a minute.', code: 'slow_down' } });

  // Stripe signs the exact bytes it sends, so this must come before JSON parsing.
  app.post('/api/stripe/webhook', express.raw({ type: 'application/json', limit: '200kb' }), async (req, res) => {
    if (!stripe) throw new Problem(404, 'not_found', 'Stripe isn’t set up.');
    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(req.body, String(req.headers['stripe-signature'] ?? ''), config.stripeWebhookSecret);
    } catch {
      throw new Problem(400, 'bad_signature', 'Invalid signature.');
    }
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      const s = event.data.object;
      if (s.payment_status === 'paid') await engine.paid(s.id, typeof s.payment_intent === 'string' ? s.payment_intent : (s.payment_intent?.id ?? null), event.id);
    }
    res.json({ received: true });
  });

  app.use('/api', limit(240));
  app.use(express.json({ limit: '20kb' }));

  // ---- public ------------------------------------------------------------
  app.get('/api/health', async (_req, res) => {
    await db.query('SELECT 1');
    res.json({ ok: true });
  });

  app.get('/api/shop', async (_req, res) => {
    const [[shop], services, staff, offers, hours] = await Promise.all([
      db.query('SELECT name, tz, currency FROM shop'),
      db.query(
        `SELECT id, name, about, minutes, price, deposit FROM services s WHERE active
           AND EXISTS (SELECT 1 FROM staff_services o JOIN staff t ON t.id = o.staff_id WHERE o.service_id = s.id AND t.active) ORDER BY id`),
      db.query('SELECT id, name, title FROM staff WHERE active ORDER BY id'),
      db.query('SELECT staff_id, service_id FROM staff_services'),
      db.query('SELECT weekday, min(opens) AS opens, max(closes) AS closes FROM hours WHERE staff_id IN (SELECT id FROM staff WHERE active) GROUP BY 1 ORDER BY 1'),
    ]);
    res.json({
      shop, services, hours, demo: config.demo, holdMinutes: HOLD_MINUTES, noticeHours: NOTICE_HOURS,
      staff: staff.map((s) => ({ ...s, services: offers.filter((o) => o.staff_id === s.id).map((o) => o.service_id) })),
    });
  });

  app.get('/api/slots', async (req, res) => {
    const q = slotQuery.parse(req.query);
    const { days } = await engine.slots({ serviceId: q.service, staffId: q.staff, from: q.from, days: q.days });
    res.json({ days });
  });

  // The soonest free time for each service. Worked out once, then kept until something changes.
  let soonest: { until: number; body: object } | null = null;
  let edition = 0;
  engine.bus.on('changed', () => { soonest = null; edition++; });
  app.get('/api/next', async (_req, res) => {
    if (!soonest || soonest.until < engine.now()) {
      const mine = edition;
      const [[shop], services] = await Promise.all([db.query('SELECT tz FROM shop'), db.query('SELECT id FROM services WHERE active ORDER BY id')]);
      const from = DateTime.fromMillis(engine.now(), { zone: shop!.tz }).toISODate()!;
      const next = await Promise.all(services.map(async (s) => {
        const { days } = await engine.slots({ serviceId: s.id, staffId: 0, from, days: 14 });
        return { serviceId: s.id, slot: days.flatMap((d) => d.slots)[0] ?? null };
      }));
      // Something may have changed while this was being worked out. Then it isn't worth keeping.
      if (mine !== edition) return void res.json({ next });
      soonest = { until: engine.now() + 60_000, body: { next } };
    }
    res.json(soonest.body);
  });

  // Tells open pages that availability changed. It carries no details about anyone.
  let listeners = 0;
  app.get('/api/events', (req, res) => {
    if (listeners >= 500) throw new Problem(503, 'busy', 'Live updates are busy.');
    listeners++;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    res.write('retry: 4000\n\n');
    const tell = (what = 'booking') => res.write(`data: ${what}\n\n`);
    const beat = setInterval(() => res.write(': still here\n\n'), 25_000);
    engine.bus.on('changed', tell);
    req.on('close', () => {
      listeners--;
      clearInterval(beat);
      engine.bus.off('changed', tell);
    });
  });

  app.post('/api/bookings', limit(20), async (req, res) => {
    const input = newBooking.parse(req.body);
    // The demo's admin is open to everyone, so visitors' own details are never stored.
    if (config.demo) {
      const name = people[createHash('sha256').update(input.requestKey).digest()[0]! % people.length]!;
      Object.assign(input, { name, email: `${name.split(' ')[0]!.toLowerCase()}@example.com`, phone: '', note: '' });
    }
    res.status(201).json(await engine.book(input));
  });

  const own = async (req: Request) => {
    const bookingId = uuid.safeParse(req.params.id);
    if (!bookingId.success) throw new Problem(404, 'not_found', 'We couldn’t find that booking.');
    engine.checkSig(bookingId.data, String(req.params.sig));
    return engine.find(bookingId.data);
  };

  app.get('/api/bookings/:id/:sig', async (req, res) => {
    const b = await own(req);
    const [payment] = await db.query('SELECT status, url FROM payments WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 1', [b.id]);
    const emails = config.demo ? await db.query('SELECT id, kind, subject, body FROM emails WHERE booking_id = $1 ORDER BY id', [b.id]) : [];
    const lapsed = b.status === 'held' && +b.hold_until <= engine.now();
    const notice = +b.starts_at - engine.now() >= NOTICE_HOURS * 3_600_000;
    res.json({
      minutes: b.minutes, ref: b.ref, status: lapsed ? 'expired' : b.status, startsAt: b.starts_at, endsAt: b.ends_at, holdUntil: b.hold_until, service: b.service, serviceId: b.service_id,
      staff: b.staff, staffId: b.staff_id, name: b.name, price: b.price, deposit: b.deposit, payment: payment?.status ?? null,
      payUrl: b.status === 'held' && !lapsed && payment?.status === 'pending' ? payment.url : null,
      canMove: b.status === 'confirmed' && notice, canCancel: ['held', 'confirmed'].includes(b.status) && +b.starts_at > engine.now(), refundable: notice, emails,
    });
  });

  app.get('/api/bookings/:id/:sig/slots', async (req, res) => {
    const b = await own(req);
    const q = slotQuery.pick({ from: true, days: true }).parse(req.query);
    const { days } = await engine.slots({ serviceId: b.service_id, staffId: b.staff_id, ignore: b.id, ...q });
    res.json({ days });
  });

  app.post('/api/bookings/:id/:sig/cancel', limit(20), async (req, res) => {
    const b = await own(req);
    await engine.cancel(b.id, 'customer');
    res.json({ ok: true });
  });

  app.post('/api/bookings/:id/:sig/move', limit(20), async (req, res) => {
    const b = await own(req);
    await engine.move(b.id, z.object({ start: moment }).parse(req.body).start, 'customer');
    res.json({ ok: true });
  });

  app.get('/api/bookings/:id/:sig/calendar.ics', async (req, res) => {
    const b = await own(req);
    const stamp = (d: Date | number) => DateTime.fromMillis(+d, { zone: 'utc' }).toFormat("yyyyMMdd'T'HHmmss'Z'");
    const text = (s: string) => s.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Slotkeeper//EN', 'BEGIN:VEVENT', `UID:${b.id}@slotkeeper`, `DTSTAMP:${stamp(engine.now())}`,
      `DTSTART:${stamp(b.starts_at)}`, `DTEND:${stamp(b.ends_at)}`, `SUMMARY:${text(`${b.service} with ${b.staff}`)}`, `DESCRIPTION:${text(`${b.shop}, reference ${b.ref}`)}`, 'END:VEVENT', 'END:VCALENDAR', ''];
    res.type('text/calendar').attachment('appointment.ics').send(lines.join('\r\n'));
  });

  // ---- built-in test checkout --------------------------------------------
  const demoPayment = async (ref: unknown) => {
    const [p] = await db.query(
      `SELECT p.*, b.status AS booking_status, b.hold_until, b.starts_at, b.price, b.staff_id, t.name AS staff, s.name AS service, (extract(epoch FROM b.ends_at - b.starts_at) / 60)::int AS minutes, shop.name AS shop, shop.currency FROM payments p
       JOIN bookings b ON b.id = p.booking_id JOIN services s ON s.id = b.service_id JOIN staff t ON t.id = b.staff_id CROSS JOIN shop WHERE p.provider = 'demo' AND p.provider_ref = $1`, [String(ref)]);
    if (!p || p.url === '') throw new Problem(404, 'not_found', 'We couldn’t find that payment.');
    return { ...p, back: `/booking/${p.booking_id}/${engine.sign(p.booking_id)}` } as Record<string, any>;
  };
  app.get('/api/demo-pay/:ref', async (req, res) => {
    const p = await demoPayment(req.params.ref);
    res.json({ amount: p.amount, currency: p.currency, service: p.service, minutes: p.minutes, staff: { id: p.staff_id, name: p.staff }, startsAt: p.starts_at, price: p.price, shop: p.shop, holdUntil: p.hold_until, open: p.status === 'pending' && p.booking_status === 'held', back: p.back });
  });
  app.post('/api/demo-pay/:ref', limit(30), async (req, res) => {
    const { card } = z.object({ card: z.enum(['works', 'declined']) }).parse(req.body);
    const p = await demoPayment(req.params.ref);
    if (card === 'declined') throw new Problem(402, 'declined', 'The bank declined this card. Your time is still held, so try another card.');
    res.json({ outcome: await engine.paid(p.provider_ref, `charge_${p.id}`), back: p.back });
  });

  // Lets visitors try to break the main promise: many people ask for one time together.
  app.post('/api/demo/race', limit(6), async (_req, res) => {
    if (!config.demo) throw new Problem(404, 'not_found', 'Not found.');
    const from = DateTime.fromMillis(engine.now(), { zone: 'utc' }).plus({ days: 2 }).toISODate()!;
    let serviceId = 0;
    let slot: { start: string; staff: number[] } | undefined;
    for (const s of await db.query('SELECT id FROM services WHERE active ORDER BY id')) {
      serviceId = s.id;
      slot = (await engine.slots({ serviceId, staffId: 0, from, days: 14 })).days.flatMap((d) => d.slots)[0];
      if (slot) break;
    }
    const time = slot;
    if (!time) throw new Problem(409, 'full', 'The demo diary is full. It resets every day.');
    const staffId = time.staff[0]!;
    const began = performance.now();
    const results = await Promise.all(
      Array.from({ length: 50 }, async (_, i) => {
        const outcome = await engine
          .book({ serviceId, staffId, start: time.start, name: people[i % people.length]!, email: `racer${i}@example.com`, phone: '', note: '', requestKey: crypto.randomUUID() })
          .then((b) => b.id, (e) => { if (e instanceof Problem && e.code === 'taken') return null; throw e; });
        return { id: outcome, ms: Math.round(performance.now() - began) };
      }),
    );
    for (const r of results) if (r.id) await engine.cancel(r.id, 'shop');
    res.json({ start: time.start, staffId, results: results.map((r) => ({ won: Boolean(r.id), ms: r.ms })) });
  });

  // ---- admin -------------------------------------------------------------
  app.post('/api/admin/login', limit(8), (req, res) => {
    const { email, password } = z.object({ email: z.string().max(200), password: z.string().max(200) }).parse(req.body);
    if (!auth.check(email, password)) throw new Problem(401, 'wrong', 'That email and password don’t match.');
    auth.start(res);
    res.json({ ok: true });
  });
  app.post('/api/admin/demo', limit(20), (_req, res) => {
    if (!config.demo) throw new Problem(404, 'not_found', 'Not found.');
    auth.start(res);
    res.json({ ok: true });
  });
  app.post('/api/admin/logout', (_req, res) => {
    auth.end(res);
    res.json({ ok: true });
  });

  const admin = express.Router();
  admin.use(auth.require, (_req, res, next) => {
    res.set('cache-control', 'no-store');
    next();
  });
  const bookingId = (req: Request) => uuid.parse(req.params.id);
  admin.get('/week', async (req, res) => {
    res.json(await week(db, date.parse(req.query.from), engine.now()));
  });
  admin.get('/slots', async (req, res) => {
    const q = slotQuery.extend({ ignore: uuid.optional() }).parse(req.query);
    const { days } = await engine.slots({ serviceId: q.service, staffId: q.staff, from: q.from, days: q.days, ignore: q.ignore, admin: true });
    res.json({ days });
  });
  admin.get('/search', async (req, res) => {
    const q = z.string().trim().min(2).max(60).parse(req.query.q).replace(/[\\%_]/g, '\\$&');
    const found = await db.query(
      `SELECT b.id, b.ref, b.name, b.status, b.starts_at AS "startsAt", s.name AS service, t.name AS staff FROM bookings b
       JOIN services s ON s.id = b.service_id JOIN staff t ON t.id = b.staff_id
       WHERE b.status IN ('held','confirmed','completed','no_show') AND (b.name ILIKE $1 OR b.email ILIKE $1 OR b.ref ILIKE $1)
       ORDER BY abs(extract(epoch FROM b.starts_at - $2::timestamptz)) LIMIT 12`, [`%${q}%`, new Date(engine.now())]);
    res.json({ found });
  });
  admin.get('/emails', async (_req, res) => {
    res.json({ emails: await db.query('SELECT id, kind, to_address AS "to", subject, body, created_at AS "createdAt", sent_at AS "sentAt", tries FROM emails ORDER BY id DESC LIMIT 60'), sending: !config.demo && Boolean(config.brevoKey) });
  });
  admin.post('/bookings/:id/status', async (req, res) => {
    const { status } = z.object({ status: z.enum(['completed', 'no_show', 'cancelled']) }).parse(req.body);
    await (status === 'cancelled' ? engine.cancel(bookingId(req), 'shop') : engine.finish(bookingId(req), status));
    res.json({ ok: true });
  });
  admin.post('/bookings/:id/move', async (req, res) => {
    const { start, staffId } = z.object({ start: moment, staffId: id }).parse(req.body);
    await engine.move(bookingId(req), start, 'shop', staffId);
    res.json({ ok: true });
  });
  admin.post('/blocks', async (req, res) => {
    const b = z.object({ staffId: id, start: moment, minutes: z.number().int().min(15).max(720), reason: z.enum(REASONS) }).parse(req.body);
    await engine.block(b.staffId, b.start, b.minutes, b.reason);
    res.status(201).json({ ok: true });
  });
  admin.delete('/blocks/:id', async (req, res) => {
    await engine.unblock(bookingId(req));
    res.json({ ok: true });
  });
  admin.use(settingsRoutes(engine));
  app.use('/api/admin', admin);

  // A free scheduler can call this while the host would otherwise be asleep.
  app.post('/api/jobs/run', limit(10), async (req, res) => {
    const hash = (s: string) => createHash('sha256').update(s).digest();
    if (!config.jobsSecret || !timingSafeEqual(hash(String(req.headers.authorization ?? '')), hash(`Bearer ${config.jobsSecret}`))) throw new Problem(404, 'not_found', 'Not found.');
    await engine.runJobs();
    res.json({ ok: true });
  });

  app.use('/api', () => {
    throw new Problem(404, 'not_found', 'Not found.');
  });

  const dist = options.dist ?? 'dist';
  if (existsSync(dist)) {
    app.use(express.static(dist, { index: false, setHeaders: (res, path) => path.includes(`${'/'}assets${'/'}`) && res.setHeader('cache-control', 'public, max-age=31536000, immutable') }));
    app.use((_req, res) => res.sendFile(join(process.cwd(), dist, 'index.html')));
  }

  app.use((e: any, _req: Request, res: Response, _next: NextFunction) => {
    if (e instanceof Problem) return void res.status(e.status).json({ error: e.message, code: e.code });
    if (e instanceof z.ZodError) return void res.status(400).json({ error: e.issues[0]?.message ?? 'Check the details.', code: 'invalid', field: e.issues[0]?.path[0] });
    if (e.type === 'entity.parse.failed' || e.type === 'entity.too.large') return void res.status(e.status).json({ error: 'That request couldn’t be read.', code: 'invalid' });
    console.error(e);
    res.status(500).json({ error: 'Something went wrong on our side. Please try again.', code: 'server' });
  });
  return app;
}
