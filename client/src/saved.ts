/** Remembers the latest booking on this device, so people can find it again without the email. */
const KEY = 'latest-booking';
export interface Saved { path: string; startsAt: string; service: string }

export function remember(b: Saved) {
  try { localStorage.setItem(KEY, JSON.stringify(b)); } catch { /* private browsing: nothing to do */ }
}
export function forget(path: string) {
  if (recall()?.path === path) try { localStorage.removeItem(KEY); } catch { /* nothing to do */ }
}
export function recall(): Saved | null {
  try {
    const b = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null;
    return b && /^\/booking\//.test(b.path) && +new Date(b.startsAt) > Date.now() ? b : null;
  } catch { return null; }
}
