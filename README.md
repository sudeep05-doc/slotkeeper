# Slotkeeper

Appointment booking with deposits, shown here as a fictional hair studio. Two customers can never get the same slot, however many ask at once.

**This is a demo product.** The studio, staff and bookings are made up, and no real money is ever taken: the app refuses to start with a live Stripe key.

## Run it

You need Node.js 22.18 or newer. No accounts, keys or database install are needed.

```bash
npm install
npm run start:local
```

Open http://localhost:8787 to book in three steps (service, time, pay), `/admin` for the owner's diary with its day view, week view, customer search and settings, and `/race` to try to double-book it.

| Command | What it does |
| --- | --- |
| `npm run dev` | Development servers that reload as you edit (http://localhost:5173) |
| `npm test` | 52 tests, including races on a real PostgreSQL server that it starts and removes |
| `npm run check` | Type checking |
| `npm run build` then `npm start` | Production build, one server for site and API |

## How a slot is protected

Checking that a time is free and then saving a booking leaves a gap in which someone else can do the same. Here PostgreSQL itself refuses overlapping bookings for one person, using an exclusion constraint in [`server/schema.sql`](server/schema.sql). With that rule removed, 200 simultaneous requests double-booked the slot. With it, exactly one wins.

## Changing settings safely

The owner can edit services, prices, the team and working hours while customers are booking.

- Every booking keeps the price, length and person it was made with, even if it is moved later.
- A customer who was shown an old price is asked to look again before anything is saved.
- Someone with upcoming bookings can't be removed, and bookings left outside new hours are listed for the owner.
- Bookings share a lock that settings changes take alone, so the two can't cross. A test pauses a booking halfway to prove it.

## What happens to the money

| Situation | Result |
| --- | --- |
| Paid in time | Booked, one email |
| The same payment event arrives twice | Second one ignored |
| Paid after the 10-minute hold, slot still free | Booked |
| Paid after the hold, slot taken by someone else | Refunded in full |
| Cancelled 24 hours or more ahead, or by the studio | Refunded |
| Cancelled later than that by the customer | Deposit kept |
| Refund fails | Retried until it works |

## Free services it can use

Copy `.env.example` to `.env` and fill in only what you want.

- **Neon** for PostgreSQL. Without it, an embedded PostgreSQL keeps data in `./data`.
- **Stripe test mode** for a real test checkout. Without it, a built-in test checkout is used. Point a Stripe webhook at `/api/stripe/webhook` with the events `checkout.session.completed` and `checkout.session.async_payment_succeeded`.
- **Brevo** for sending email. Without it, emails are written but not sent.
- **Render** for hosting, with the included `render.yaml`. Set `DATABASE_URL` to a Neon address there: the embedded database needs about 930 MB of memory, against about 160 MB when connected to a server.

A free host sleeps when nobody visits, and reminders wait until it wakes. A free scheduler can call `POST /api/jobs/run` with the header `Authorization: Bearer <JOBS_SECRET>` to prevent that.

## Demo mode

`DEMO_MODE=1` (the default) opens the owner's diary to everyone, resets the data daily and never sends email. Because the diary is public, what visitors type is never stored: bookings are saved under sample names, and new services and people are named from a list. Sample settings return an hour after the last change. Set `DEMO_MODE=0` with an admin email and password to run it privately.

## Known limits

- One studio per installation, and one server process: live updates don't pass between servers.
- Opening hours repeat every week. A holiday is entered by blocking time for each person.
- Stripe's signature checks are tested, but the live connection to Stripe's test mode has not been tried with real test keys. The same goes for Neon, Brevo and Render.
