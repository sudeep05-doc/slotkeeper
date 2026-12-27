CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS shop (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  name text NOT NULL,
  tz text NOT NULL,
  currency text NOT NULL,
  seeded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS staff (
  id int PRIMARY KEY,
  name text NOT NULL,
  title text NOT NULL
);

-- Added with the settings page, so older databases gain them on the next start.
ALTER TABLE shop ADD COLUMN IF NOT EXISTS settings_at timestamptz;   -- last change made on the settings page
ALTER TABLE staff ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
CREATE SEQUENCE IF NOT EXISTS catalogue_ids START 100;               -- ids are never reused, so an old page can't book the wrong thing

CREATE TABLE IF NOT EXISTS hours (
  staff_id int NOT NULL REFERENCES staff ON DELETE CASCADE,
  weekday int NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  opens int NOT NULL,   -- minutes after midnight, in the shop's time zone
  closes int NOT NULL,
  PRIMARY KEY (staff_id, weekday, opens),
  CHECK (opens >= 0 AND closes <= 1440 AND closes > opens)
);

CREATE TABLE IF NOT EXISTS services (
  id int PRIMARY KEY,
  name text NOT NULL,
  about text NOT NULL,
  minutes int NOT NULL CHECK (minutes BETWEEN 5 AND 480),
  buffer int NOT NULL DEFAULT 0 CHECK (buffer BETWEEN 0 AND 120),
  price int NOT NULL CHECK (price >= 0),        -- smallest unit, e.g. paise
  deposit int NOT NULL CHECK (deposit >= 0),
  active boolean NOT NULL DEFAULT true,
  CHECK (deposit <= price)
);

CREATE TABLE IF NOT EXISTS staff_services (
  staff_id int NOT NULL REFERENCES staff ON DELETE CASCADE,
  service_id int NOT NULL REFERENCES services ON DELETE CASCADE,
  PRIMARY KEY (staff_id, service_id)
);

CREATE TABLE IF NOT EXISTS bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE,
  staff_id int NOT NULL REFERENCES staff,
  service_id int REFERENCES services,           -- null for time blocked by staff
  status text NOT NULL CHECK (status IN ('held','confirmed','completed','no_show','cancelled','expired','blocked')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  busy_until timestamptz NOT NULL,              -- ends_at plus clean-up time
  hold_until timestamptz,
  name text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  price int NOT NULL DEFAULT 0,
  deposit int NOT NULL DEFAULT 0,
  request_key text UNIQUE,                      -- a retried request returns the same booking
  reminded_for timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at AND busy_until >= ends_at),

  -- The heart of the app. Postgres itself refuses two active bookings that
  -- overlap for the same person, however many requests arrive at once.
  CONSTRAINT no_double_booking EXCLUDE USING gist (
    staff_id WITH =,
    tstzrange(starts_at, busy_until) WITH &&
  ) WHERE (status IN ('held','confirmed','completed','no_show','blocked'))
);
CREATE INDEX IF NOT EXISTS bookings_by_time ON bookings (starts_at);
CREATE INDEX IF NOT EXISTS bookings_holds ON bookings (hold_until) WHERE status = 'held';

CREATE TABLE IF NOT EXISTS payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES bookings ON DELETE CASCADE,
  provider text NOT NULL,
  provider_ref text NOT NULL UNIQUE,
  charge_ref text,
  url text NOT NULL,
  amount int NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','paid','refund_due','refunded','void')),
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz
);
CREATE INDEX IF NOT EXISTS payments_by_booking ON payments (booking_id);

-- Payment companies may deliver the same event more than once.
CREATE TABLE IF NOT EXISTS webhook_events (
  id text PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now()
);

-- Emails are written in the same transaction as the change they describe, then sent.
CREATE TABLE IF NOT EXISTS emails (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id uuid REFERENCES bookings ON DELETE CASCADE,
  kind text NOT NULL,
  to_address text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  tries int NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS emails_unsent ON emails (id) WHERE sent_at IS NULL;
