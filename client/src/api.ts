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

type News = 'booking' | 'settings';
const listeners = new Set<(what: News) => void>();
let source: EventSource | null = null;
let missed = false;

/**
 * One connection for the whole page, and none while the tab is hidden: browsers only
 * allow about six per site across all tabs, and a free host can only sleep once nobody is connected.
 */
function connect() {
  if (!listeners.size || document.hidden) {
    if (source) missed = true;
    source?.close();
    source = null;
    return;
  }
  if (source) return;
  source = new EventSource('/api/events');
  source.onmessage = (e) => listeners.forEach((l) => l(e.data));
  source.onerror = () => { missed = true; };
  // Something may have changed while disconnected, so check everything.
  source.onopen = () => { if (missed) listeners.forEach((l) => l('settings')); missed = false; };
}
document.addEventListener('visibilitychange', connect);

function listen(fn: (what: News) => void) {
  listeners.add(fn);
  connect();
  return () => { listeners.delete(fn); connect(); };
}

/** Runs the callback when a booking or a setting changes, or only for settings. */
export function useLive(refresh: () => void, only?: 'settings') {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const stop = listen((what) => {
      if (only && what !== only) return;
      clearTimeout(timer);
      timer = setTimeout(() => latest.current(), 150 + Math.random() * 250);
    });
    return () => { clearTimeout(timer); stop(); };
  }, []);
}
