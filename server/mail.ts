import { DateTime } from 'luxon';
import type { Config } from './config.ts';
import type { Row, Sql } from './db.ts';

export type MailKind = 'confirmed' | 'moved' | 'cancelled' | 'reminder' | 'slot_lost';

export const money = (amount: number, currency: string) =>
  new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en', { style: 'currency', currency, maximumFractionDigits: amount % 100 ? 2 : 0 }).format(amount / 100);

/** Writes an email into the outbox. Call it inside the transaction that makes the change. */
export async function queueMail(sql: Sql, kind: MailKind, b: Row, link: string, refund = false): Promise<void> {
  const when = DateTime.fromJSDate(b.starts_at, { zone: b.tz }).toFormat("cccc d LLLL 'at' h:mm a");
  const deposit = money(b.deposit, b.currency);
  const [subject, opening] = {
    confirmed: [`Booked: ${b.service} on ${when}`, `You’re booked in with ${b.staff} for ${b.service} on ${when}.`],
    moved: [`New time: ${b.service} on ${when}`, `Your ${b.service} with ${b.staff} is now on ${when}.`],
    cancelled: [`Cancelled: ${b.service} on ${when}`, `Your ${b.service} on ${when} is cancelled.`],
    reminder: [`Reminder: ${b.service} on ${when}`, `A reminder that ${b.staff} is expecting you for ${b.service} on ${when}.`],
    slot_lost: ['Your payment is being refunded', `Your payment arrived after the ${b.service} slot on ${when} was released, and someone else had booked it.`],
  }[kind] as [string, string];
  const moneyLine =
    kind === 'slot_lost' || (kind === 'cancelled' && refund) ? `Your ${deposit} deposit is being refunded in full.`
    : kind === 'cancelled' ? (b.paid ? `The ${deposit} deposit isn’t refundable this close to the appointment.` : '')
    : b.deposit ? `Deposit paid: ${deposit}. To pay on the day: ${money(b.price - b.deposit, b.currency)}.` : `To pay on the day: ${money(b.price, b.currency)}.`;
  const last = kind === 'cancelled' || kind === 'slot_lost' ? 'Book another time' : 'Change or cancel';
  const body = [`Hello ${b.name},`, opening, moneyLine, `${last}: ${link}`, `Reference ${b.ref}\n${b.shop}`].filter(Boolean).join('\n\n');
  await sql.query('INSERT INTO emails (booking_id, kind, to_address, subject, body) VALUES ($1,$2,$3,$4,$5)', [b.id, kind, b.email, subject, body]);
}

export type Send = (mail: { to: string; subject: string; body: string }) => Promise<void>;

/** Brevo when it is set up, otherwise nothing leaves this computer. Demo mode never sends. */
export function openMail(config: Config): Send {
  if (config.demo || !config.brevoKey || !config.mailFrom) return async () => {};
  return async ({ to, subject, body }) => {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': config.brevoKey, 'content-type': 'application/json' },
      body: JSON.stringify({ sender: { email: config.mailFrom, name: 'Bookings' }, to: [{ email: to }], subject, textContent: body }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Email service answered ${res.status}`);
  };
}
