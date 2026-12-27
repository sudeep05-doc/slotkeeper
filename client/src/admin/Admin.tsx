import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError, useLive } from '../api';
import { addDays, dayPart, minutesText, useFormat } from '../format';
import { Face, Icon, Logo, Portrait } from '../Art';
import { DayView, type Item } from './DayView';
import { Details } from './Details';
import { Settings } from './Settings';

export default function Admin() {
  const f = useFormat();
  const [day, setDay] = useState(f.today);
  const [data, setData] = useState<any>(null);
  const [out, setOut] = useState(false);
  const [tab, setTab] = useState<'diary' | 'emails' | 'settings'>('diary');
  const [visited, setVisited] = useState(false);
  const [view, setView] = useState<'day' | 'week'>('day');
  const [open, setOpen] = useState<string | null>(null);
  const [blocking, setBlocking] = useState<{ staffId: number; at: number } | null>(null);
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
  useEffect(() => {
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(null); setBlocking(null); } };
    addEventListener('keydown', close);
    return () => removeEventListener('keydown', close);
  }, []);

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
  const visit = (d: string, id: string | null = null) => { setTab('diary'); setView('day'); setDay(d); setOpen(id); setBlocking(null); };

  if (out) return <SignIn onDone={load} />;
  if (!data) return <main className="waiting"><p role="status">Opening the diary…</p></main>;
  const items: Item[] = data.bookings;
  const shown = items.filter((b) => f.dayOf(b.startsAt) === day);
  const selected = items.find((b) => b.id === open);
  const g = data.figures;
  // People who have left still show on days they worked.
  const working = data.staff.filter((s: any) => s.active);
  const lanes = data.staff.filter((s: any) => s.active || shown.some((b) => b.staffId === s.id));
  const week = Array.from({ length: 7 }, (_, i) => addDays(data.start, i));
  const step = view === 'day' ? 1 : 7;

  return (
    <div className="admin">
      <header className="rail">
        <Link to="/" className="brand"><Logo /><span>{f.shop.name}</span></Link>
        <nav aria-label="Owner pages">
          <button aria-pressed={tab === 'diary'} onClick={() => setTab('diary')}><Icon name="calendar" />Diary</button>
          <button aria-pressed={tab === 'emails'} onClick={() => setTab('emails')}><Icon name="mail" />Emails</button>
          <button aria-pressed={tab === 'settings'} onClick={() => { setTab('settings'); setVisited(true); }}><Icon name="sliders" />Settings</button>
        </nav>
        {f.demo && tab !== 'settings' && <p className="rail-note">Everyone trying the demo shares this diary. Names are made up, and it resets daily.</p>}
        <button className="rail-out" onClick={async () => { await api('/admin/logout', {}); setOut(true); setData(null); }}><Icon name="out" />Sign out</button>
      </header>
      <main id="main">
        {/* Stays in place once opened, so half-finished changes survive a look at the diary. */}
        {visited && <div className="settings" hidden={tab !== 'settings'}><Settings say={(text, bad) => setToast({ text, bad })} onVisit={visit} onOut={() => setOut(true)} /></div>}
        {tab === 'emails' ? <Emails /> : tab === 'diary' && (
          <>
            <div className="desk-top">
              <h1>{view === 'day' ? <><span className="near">{/Today|Tomorrow/.test(f.nearDay(atMinute(day, 720, f.shop.tz))) ? `${f.nearDay(atMinute(day, 720, f.shop.tz))}, ` : ''}</span>{dayPart(day, { weekday: 'long', day: 'numeric', month: 'long' })}</> : `${dayPart(data.start, { day: 'numeric', month: 'long' })} to ${dayPart(addDays(data.start, 6), { day: 'numeric', month: 'long' })}`}</h1>
              <Search onPick={visit} />
              <button className="btn" onClick={() => { setView('day'); setBlocking({ staffId: working[0].id, at: 780 }); setOpen(null); }}>Block time</button>
            </div>
            <dl className="figures" aria-label="This week">
              <div><dt>Appointments this week</dt><dd>{g.appointments}</dd></div>
              <div><dt>Value of these bookings</dt><dd>{f.money(g.value)}</dd></div>
              <div><dt>Deposits taken</dt><dd>{f.money(g.deposits)}</dd></div>
              <div><dt>Missed, last 30 days</dt><dd>{g.finished ? `${Math.round((g.missed / g.finished) * 100)}%` : '0%'}<small>{g.missed} of {g.finished}</small></dd></div>
            </dl>
            <div className="desk-nav">
              <div className="arrows">
                <button onClick={() => setDay(addDays(day, -step))} aria-label={view === 'day' ? 'Previous day' : 'Previous week'}><Icon name="left" /></button>
                <button className="now-button" onClick={() => setDay(f.today())}>Today</button>
                <button onClick={() => setDay(addDays(day, step))} aria-label={view === 'day' ? 'Next day' : 'Next week'}><Icon name="right" /></button>
              </div>
              {view === 'day' && (
                <div className="tabs" role="group" aria-label="Day">
                  {week.map((d) => {
                    const n = items.filter((b) => f.dayOf(b.startsAt) === d && b.status !== 'blocked').length;
                    return <button key={d} aria-pressed={d === day} className={d === f.today() ? 'is-today' : ''} onClick={() => { setDay(d); setOpen(null); }}><span>{dayPart(d, { weekday: 'short' })} <b>{dayPart(d, { day: 'numeric' })}</b></span><small>{n}<span> booked</span></small></button>;
                  })}
                </div>
              )}
              <div className="switch" role="group" aria-label="View">
                <button aria-pressed={view === 'day'} onClick={() => setView('day')}>Day</button>
                <button aria-pressed={view === 'week'} onClick={() => { setView('week'); setOpen(null); setBlocking(null); }}>Week</button>
              </div>
            </div>
            {view === 'week' ? <WeekView days={week} items={items} staff={data.staff} onOpen={(b) => visit(f.dayOf(b.startsAt), b.id)} onDay={(d) => visit(d)} /> : (
              <div className={`diary ${selected || blocking ? 'with-panel' : ''}`}>
                <DayView day={day} items={shown} staff={lanes} hours={data.hours} load={g.byStaff} openId={open}
                  onOpen={(id) => { setOpen(id); setBlocking(null); }} onEmpty={(staffId, at) => { setBlocking({ staffId, at }); setOpen(null); }}
                  onMove={(b, start, staffId) => act(api(`/admin/bookings/${b.id}/move`, { start, staffId }), `${b.name} moved to ${f.time(start)}`)} />
                {selected && <Details key={selected.id} b={selected} staff={working} act={act} onClose={() => setOpen(null)} />}
                {blocking && <Block key={`${blocking.staffId}/${blocking.at}`} day={day} first={blocking} staff={working} act={act} onClose={() => setBlocking(null)} />}
              </div>
            )}
          </>
        )}
      </main>
      <div className="toasts" role="status">{toast && <p className={toast.bad ? 'toast bad' : 'toast'}>{toast.text}</p>}</div>
    </div>
  );
}

/** Finds a customer by name, email or reference, in any week. */
function Search({ onPick }: { onPick: (day: string, id: string) => void }) {
  const f = useFormat();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<any[] | null>(null);
  useEffect(() => {
    if (q.trim().length < 2) return setFound(null);
    let stale = false;
    const t = setTimeout(() => api(`/admin/search?q=${encodeURIComponent(q.trim())}`).then((r) => !stale && setFound(r.found), () => !stale && setFound([])), 180);
    return () => { stale = true; clearTimeout(t); };
  }, [q]);
  return (
    <div className="search" onKeyDown={(e) => e.key === 'Escape' && setQ('')} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setQ(''); }}>
      <Icon name="search" />
      <input type="search" aria-label="Find a customer or reference" placeholder="Find a customer" value={q} onChange={(e) => setQ(e.target.value)} />
      {found && (
        <div className="found">
          <p className="sr" role="status">{found.length} found</p>
          {!found.length && <p>No bookings match “{q.trim()}”.</p>}
          {found.map((b) => <button key={b.id} onClick={() => { setQ(''); onPick(f.dayOf(b.startsAt), b.id); }}><b>{b.name}</b><span>{f.nearDay(b.startsAt)}, {f.time(b.startsAt)}, {b.service} with {b.staff}</span></button>)}
        </div>
      )}
    </div>
  );
}

function WeekView({ days, items, staff, onOpen, onDay }: { days: string[]; items: Item[]; staff: any[]; onOpen: (b: Item) => void; onDay: (d: string) => void }) {
  const f = useFormat();
  return (
    <div className="weekview">
      {days.map((d) => {
        const list = items.filter((b) => f.dayOf(b.startsAt) === d);
        return (
          <section key={d} className={d === f.today() ? 'is-today' : ''} aria-label={dayPart(d, { weekday: 'long', day: 'numeric', month: 'long' })}>
            <button className="week-day" onClick={() => onDay(d)}>{dayPart(d, { weekday: 'short' })} <b>{dayPart(d, { day: 'numeric' })}</b></button>
            {!list.length && <p className="soft">Nothing booked</p>}
            {list.map((b) => {
              const who = staff.find((s) => s.id === b.staffId);
              return <button key={b.id} className={`mini ${b.status}`} onClick={() => onOpen(b)}><Face id={b.staffId} name={who.name} size={28} /><b>{f.time(b.startsAt)}</b><span>{b.name}<span className="sr">, {b.service} with {who.name}</span></span></button>;
            })}
          </section>
        );
      })}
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
    <div className="door">
      <Portrait from="xMin" />
      <main>
        <Link to="/" className="brand"><Logo />{f.shop.name}</Link>
        <h1>The owner’s diary</h1>
        {f.demo ? (
          <><p className="lead">In the demo, anyone can look around. Move bookings, block time, or mark someone as missed.</p><button className="btn big" onClick={() => enter('/admin/demo', {})}>Open the demo diary</button></>
        ) : (
          <form onSubmit={(e: FormEvent<HTMLFormElement>) => { e.preventDefault(); void enter('/admin/login', Object.fromEntries(new FormData(e.currentTarget))); }}>
            <label>Email<input name="email" type="email" required autoComplete="username" /></label>
            <label>Password<input name="password" type="password" required autoComplete="current-password" /></label>
            <button className="btn big">Sign in</button>
          </form>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <Link to="/">Back to booking</Link>
      </main>
    </div>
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

function Block({ day, first, staff, act, onClose }: { day: string; first: { staffId: number; at: number }; staff: any[]; act: (w: Promise<unknown>, t: string) => Promise<boolean>; onClose: () => void }) {
  const f = useFormat();
  const times = Array.from({ length: 64 }, (_, i) => 420 + i * 15);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    if (await act(api('/admin/blocks', { staffId: Number(d.staff), start: atMinute(day, Number(d.at), f.shop.tz), minutes: Number(d.minutes), reason: d.reason }), 'Time blocked')) onClose();
  }
  return (
    <form className="side" onSubmit={save} aria-label="Block time">
      <div className="side-top"><h2>Block time</h2><button type="button" className="shut" aria-label="Close" onClick={onClose}><Icon name="close" /></button></div>
      <p className="soft">Customers won’t be offered this time.</p>
      <label>Who<select name="staff" defaultValue={first.staffId}>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label>From<select name="at" defaultValue={first.at}>{times.map((t) => <option key={t} value={t}>{f.time(atMinute(day, t, f.shop.tz))}</option>)}</select></label>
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
