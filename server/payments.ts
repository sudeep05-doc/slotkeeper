import { randomBytes } from 'node:crypto';
import Stripe from 'stripe';
import type { Config } from './config.ts';

export interface CheckoutRequest {
  bookingId: string;
  description: string;
  amount: number;
  currency: string;
  returnUrl: string;
}
export interface PaymentProvider {
  name: 'demo' | 'stripe';
  createCheckout(r: CheckoutRequest): Promise<{ ref: string; url: string }>;
  /** Stops an unpaid checkout from being paid later. */
  expire(ref: string): Promise<void>;
  /** Safe to call twice: the same key never refunds twice. */
  refund(chargeRef: string, key: string): Promise<void>;
}

/** A pretend checkout inside this app, for running with no accounts at all. */
export const demoProvider: PaymentProvider = {
  name: 'demo',
  async createCheckout() {
    const ref = `demo_${randomBytes(18).toString('base64url')}`;
    return { ref, url: `/pay/${ref}` };
  },
  async expire() {},
  async refund() {},
};

export function stripeProvider(stripe: Stripe): PaymentProvider {
  return {
    name: 'stripe',
    async createCheckout(r) {
      const session = await stripe.checkout.sessions.create(
        {
          mode: 'payment',
          client_reference_id: r.bookingId,
          line_items: [{ quantity: 1, price_data: { currency: r.currency.toLowerCase(), unit_amount: r.amount, product_data: { name: r.description } } }],
          success_url: `${r.returnUrl}?paid=1`,
          cancel_url: r.returnUrl,
          // Stripe's shortest allowed expiry. The hold is shorter, so expire() closes it earlier.
          expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
        },
        { idempotencyKey: `checkout-${r.bookingId}` },
      );
      return { ref: session.id, url: session.url! };
    },
    async expire(ref) {
      await stripe.checkout.sessions.expire(ref);
    },
    async refund(chargeRef, key) {
      await stripe.refunds.create({ payment_intent: chargeRef }, { idempotencyKey: `refund-${key}` });
    },
  };
}

export function openPayments(config: Config): { provider: PaymentProvider; stripe?: Stripe } {
  if (!config.stripeKey) return { provider: demoProvider };
  const stripe = new Stripe(config.stripeKey);
  return { provider: stripeProvider(stripe), stripe };
}
