import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError, useLive } from '../api';
import { addDays, dayPart, minutesText, useFormat } from '../format';
import { Flower } from '../Frame';
import { DayView, type Item } from './DayView';
import { Details } from './Details';

export default function Admin() {
  const f = useFormat();
  const [day, setDay] = useState(f.today);
  const [data, setData] = useState<any>(null);
  const [out, setOut] = useState(false);
  const [tab, setTab] = useState<'diary' | 'emails'>('diary');
  const [open, setOpen] = useState<string | null>(null);
  const [blocking, setBlocking] = useState(false);
  const [toast, setToast] = useState<{ text: string; bad?: boolean } | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api(`/admin/week?from=${day}`));
      setOut(false);
    } catch (e) {
      if ((e as ApiError).code === 'signed_out') setOut(true);
      else setToast({ text: (e as Error).message, bad: true });
    }
  }, [day]);
  useEffect(() => { void load(); }, [load]);
  useLive(load);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  async function act(work: Promise<unknown>, text: string) {
    try {
      await work;
      setToast({ text });
      await load();
      return true;
    } catch (e) {
      setToast({ text: (e as Error).message, bad: true });
      await load();
      return false;
    }
  }

  if (out) return <SignIn onDone={load} />;
  if (!data) return <main className="waiting"><p role="status">Opening the diary…</p></main>;
  const items: Item[] = data.bookings;
  const today = items.filter((b) => f.dayOf(b.startsAt) === day);
  const selected = items.find((b) => b.id === open);
  const g = data.figures;

  return (
    <div className="admin">
      <header className="admin-top">
        <Link to="/" className="brand"><Flower />{f.shop.name}</Link>
        <nav aria-label="Owner pages">
          <button aria-pressed={tab === 'diary'} onClick={() => setTab('diary')}>Diary</button>
          <button aria-pressed={tab === 'emails'} onClick={() => setTab('emails')}>Emails</button>
        </nav>
        <button className="link" onClick={async () => { await api('/admin/logout', {}); setOut(true); setData(null); }}>Sign out</button>
      </header>
      {f.demo && <aside className="demo-bar" aria-label="About this demo">Everyone trying the demo shares this diary. It resets every day, and all names are made up.</aside>}
      <main id="main" className="wide">
        {tab === 'emails' ? <Emails /> : (
          <>
            <div className="week-bar">
              <h1>{dayPart(day, { weekday: 'long', day: 'numeric', month: 'long' })}</h1>
              <div className="arrows">
                <button onClick={() => setDay(addDays(day, -7))} aria-label="Previous week">←</button>
                <button className="wide-arrow" onClick={() => setDay(f.today())}>Today</button>
                <button onClick={() => setDay(addDays(day, 7))} aria-label="Next week">→</button>
              </div>
              <button className="btn" onClick={() => { setBlocking(true); setOpen(null); }}>Block time</button>
            </div>
            <div className="days admin-days" role="group" aria-label="Day">
              {Array.from({ length: 7 }, (_, i) => addDays(data.start, i)).map((d) => {
                const n = items.filter((b) => f.dayOf(b.startsAt) === d && b.status !== 'blocked').length;
                return (
                  <button key={d} className="day" aria-pressed={d === day} onClick={() => { setDay(d); setOpen(null); }}>
                    <span>{dayPart(d, { weekday: 'short' })}</span><b>{dayPart(d, { day: 'numeric' })}</b><small>{n}<span> booked</span></small>
                  </button>
                );
              })}
            </div>
            <dl className="figures" aria-label="This week">
              <div><dt>Appointments this week</dt><dd>{g.appointments}</dd></div>
              <div><dt>Value of this week’s bookings</dt><dd>{f.money(g.value)}</dd></div>
              <div><dt>Deposits taken</dt><dd>{f.money(g.deposits)}</dd></div>
              <div><dt>Missed, last 30 days</dt><dd>{g.finished ? `${Math.round((g.missed / g.finished) * 100)}%` : '0%'}<small>{g.missed} of {g.finished}</small></dd></div>
            </dl>
            <div className={`diary ${selected || blocking ? 'with-panel' : ''}`}>
              <DayView day={day} items={today} staff={data.staff} hours={data.hours} load={g.byStaff} openId={open}
                onOpen={(id) => { setOpen(id); setBlocking(false); }}
                onMove={(b, start, staffId) => act(api(`/admin/bookings/${b.id}/move`, { start, staffId }), `${b.name} moved to ${f.time(start)}`)} />
              {selected && <Details key={selected.id} b={selected} staff={data.staff} act={act} onClose={() => setOpen(null)} />}
              {blocking && <Block day={day} staff={data.staff} act={act} onClose={() => setBlocking(false)} />}
            </div>
          </>
        )}
      </main>
      <div className="toasts" role="status">{toast && <p className={toast.bad ? 'toast bad' : 'toast'}>{toast.text}</p>}</div>
    </div>
  );
}

function SignIn({ onDone }: { onDone: () => void }) {
  const f = useFormat();
  const [error, setError] = useState('');
  const enter = async (path: string, body: object) => {
    setError('');
    try { await api(path, body); onDone(); } catch (e) { setError((e as Error).message); }
  };
  return (
    <main className="waiting">
      <div className="panel narrow">
        <Flower />
        <h1>The owner’s diary</h1>
        {f.demo ? (
          <><p>In the demo, anyone can look around. Move bookings, block time, or mark someone as missed.</p><button className="btn" onClick={() => enter('/admin/demo', {})}>Open the demo diary</button></>
        ) : (
          <form onSubmit={(e: FormEvent<HTMLFormElement>) => { e.preventDefault(); void enter('/admin/login', Object.fromEntries(new FormData(e.currentTarget))); }}>
            <label>Email<input name="email" type="email" required autoComplete="username" /></label>
            <label>Password<input name="password" type="password" required autoComplete="current-password" /></label>
            <button className="btn">Sign in</button>
          </form>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <Link to="/">Back to booking</Link>
      </div>
    </main>
  );
}

function Emails() {
  const f = useFormat();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => { api('/admin/emails').then(setData, (e) => setError(e.message)); }, []);
  if (!data) return <p role="status">{error || 'Opening emails…'}</p>;
  return (
    <section className="mails">
      <h1>Emails</h1>
      <p className="soft">{data.sending ? 'Newest first.' : 'These are written but not sent, because no email service is connected.'}</p>
      {!data.emails.length && <p>No emails yet. Make a booking or move one to see what customers get.</p>}
      {data.emails.map((m: any) => (
        <details key={m.id}><summary>{m.subject}<span className="soft">{m.to}, {f.longDay(m.createdAt)} {f.time(m.createdAt)}{data.sending && !m.sentAt ? (m.tries >= 5 ? ', could not be sent' : ', waiting to send') : ''}</span></summary><pre>{m.body}</pre></details>
      ))}
    </section>
  );
}

function Block({ day, staff, act, onClose }: { day: string; staff: any[]; act: (w: Promise<unknown>, t: string) => Promise<boolean>; onClose: () => void }) {
  const f = useFormat();
  const times = Array.from({ length: 48 }, (_, i) => 480 + i * 15);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    if (await act(api('/admin/blocks', { staffId: Number(d.staff), start: atMinute(day, Number(d.at), f.shop.tz), minutes: Number(d.minutes), reason: d.reason }), 'Time blocked')) onClose();
  }
  return (
    <form className="side" onSubmit={save} aria-label="Block time">
      <div className="side-top"><h2>Block time</h2><button type="button" className="link" onClick={onClose}>Close</button></div>
      <p className="soft">Customers won’t be offered this time.</p>
      <label>Who<select name="staff">{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label>From<select name="at" defaultValue={780}>{times.map((t) => <option key={t} value={t}>{f.time(atMinute(day, t, f.shop.tz))}</option>)}</select></label>
      <label>For<select name="minutes" defaultValue={60}>{[15, 30, 45, 60, 90, 120, 180, 240, 480].map((m) => <option key={m} value={m}>{minutesText(m)}</option>)}</select></label>
      <label>Why<select name="reason">{['Lunch', 'Training', 'Leave', 'Personal'].map((r) => <option key={r}>{r}</option>)}</select></label>
      <button className="btn">Block this time</button>
    </form>
  );
}

/** The real moment when the shop's clock shows this many minutes after midnight. */
export function atMinute(day: string, minutes: number, tz: string): string {
  const guess = Date.parse(`${day}T00:00Z`) + minutes * 60_000;
  const offset = (at: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(at).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year!, p.month! - 1, p.day, p.hour, p.minute) - at;
  };
  const first = guess - offset(guess);
  return new Date(guess - offset(first)).toISOString();
}
