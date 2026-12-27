import { DateTime } from 'luxon';

export interface Busy { start: number; end: number }
export interface Shift { opens: number; closes: number }
export interface SlotInput {
  /** Day in the shop's time zone, yyyy-mm-dd */
  date: string;
  tz: string;
  shifts: Shift[];
  busy: Busy[];
  minutes: number;
  buffer: number;
  /** Nothing may start before this moment (ms) */
  notBefore: number;
  step?: number;
}

/**
 * Free start times for one person on one day, in ms.
 * Wall-clock times are turned into real moments one by one, so days when the
 * clocks change come out right: skipped hours vanish and no slot is offered twice.
 */
export function freeSlots({ date, tz, shifts, busy, minutes, buffer, notBefore, step = 15 }: SlotInput): number[] {
  const day = DateTime.fromISO(date, { zone: tz });
  if (!day.isValid) return [];
  const found = new Set<number>();
  for (const shift of shifts) {
    const closes = wall(day, shift.closes);
    if (closes === null) continue;
    for (let at = shift.opens; at + minutes <= shift.closes; at += step) {
      const start = wall(day, at);
      if (start === null || start < notBefore) continue;
      const end = start + minutes * 60_000;
      const busyUntil = end + buffer * 60_000;
      if (end > closes) continue;
      if (busy.some((b) => start < b.end && b.start < busyUntil)) continue;
      found.add(start);
    }
  }
  return [...found].sort((a, b) => a - b);
}

/** The moment a clock on the wall shows this time, or null if the clocks skip it. */
function wall(day: DateTime, minutes: number): number | null {
  if (minutes === 1440) return day.plus({ days: 1 }).startOf('day').toMillis();
  const [hour, minute] = [Math.floor(minutes / 60), minutes % 60];
  const t = day.set({ hour, minute, second: 0, millisecond: 0 });
  return t.hour === hour && t.minute === minute ? t.toMillis() : null;
}
