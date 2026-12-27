import { createContext, useContext, useEffect, useState } from 'react';
import type { Shop } from './api';

export const ShopContext = createContext<Shop & { reload: () => void }>(null!);

/** All dates and money are shown the shop's way, wherever the visitor is. */
export function useFormat() {
  const data = useContext(ShopContext);
  const { tz, currency } = data.shop;
  const make = (o: Intl.DateTimeFormatOptions) => (d: string | Date) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...o }).format(new Date(d));
  return {
    ...data,
    time: (d: string | Date) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(d)),
    longDay: make({ weekday: 'long', day: 'numeric', month: 'long' }),
    money: (n: number) => new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en', { style: 'currency', currency, maximumFractionDigits: n % 100 ? 2 : 0 }).format(n / 100),
    symbol: new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en', { style: 'currency', currency }).formatToParts(0).find((p) => p.type === 'currency')!.value,
    today: () => isoDay(new Date(), tz),
    minuteOfDay: (d: string | Date) => {
      const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(d)).split(':').map(Number);
      return h! * 60 + m!;
    },
    dayOf: (d: string | Date) => isoDay(new Date(d), tz),
    /** Today, Tomorrow, or a short date */
    nearDay: (d: string | Date) => {
      const day = isoDay(new Date(d), tz), today = isoDay(new Date(), tz);
      return day === today ? 'Today' : day === addDays(today, 1) ? 'Tomorrow' : make({ weekday: 'short', day: 'numeric', month: 'short' })(d);
    },
    clockHour: (minutes: number) => `${((Math.floor(minutes / 60) + 11) % 12) + 1}${minutes % 60 ? `:${String(minutes % 60).padStart(2, '0')}` : ''} ${minutes < 720 || minutes === 1440 ? 'AM' : 'PM'}`,
    elsewhere: Intl.DateTimeFormat().resolvedOptions().timeZone !== tz,
  };
}
const isoDay = (d: Date, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);

// Plain calendar dates, handled in UTC so the visitor's own time zone can't shift them.
export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const dayPart = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(new Date(`${iso}T00:00Z`));
export const minutesText = (n: number) => (n < 60 ? `${n} min` : `${Math.floor(n / 60)} hr${n % 60 ? ` ${n % 60} min` : ''}`);

export function useCountdown(until: string | null | undefined) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!until) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  const left = until ? Math.max(0, Math.ceil((+new Date(until) - now) / 1000)) : 0;
  return { left, text: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` };
}
