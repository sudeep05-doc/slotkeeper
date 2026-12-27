import { useEffect, useRef } from 'react';

export interface Service { id: number; name: string; about: string; minutes: number; price: number; deposit: number }
export interface Person { id: number; name: string; title: string; services: number[] }
export interface Shop {
  shop: { name: string; tz: string; currency: string };
  services: Service[];
  staff: Person[];
  hours: { weekday: number; opens: number; closes: number }[];
  demo: boolean;
  holdMinutes: number;
  noticeHours: number;
}
export interface Slot { start: string; staff: number[] }
export interface Day { date: string; slots: Slot[] }

export class ApiError extends Error {
  code: string;
  field?: string;
  constructor(message: string, code: string, field?: string) {
    super(message);
    this.code = code;
    this.field = field;
  }
}

export async function api<T = any>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  } catch {
    throw new ApiError('You seem to be offline. Check your connection and try again.', 'offline');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new ApiError(data?.error ?? 'The server didn’t answer. Please try again.', data?.code ?? 'server', data?.field);
  return data;
}

/** Runs the callback whenever anyone's booking changes availability. */
export function useLive(refresh: () => void) {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    const source = new EventSource('/api/events');
    let timer: ReturnType<typeof setTimeout>;
    source.onmessage = () => {
      clearTimeout(timer);
      timer = setTimeout(() => latest.current(), 150 + Math.random() * 250);
    };
    return () => {
      clearTimeout(timer);
      source.close();
    };
  }, []);
}
