import { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, type Slot } from '../api';
import { Icon } from '../Art';
import { useCountdown, useFormat } from '../format';
import { Frame } from '../Frame';
import { forget, remember } from '../saved';
import { SlotPicker } from '../SlotPicker';
import { Ticket } from '../Ticket';

export function Booking() {
  const { id, sig } = useParams();
  const [params] = useSearchParams();
  const f = useFormat();
  const path = `/bookings/${id}/${sig}`;
  const [b, setB] = useState<any>(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'view' | 'move' | 'cancel'>('view');
  const [slot, setSlot] = useState<Slot | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const { left, text } = useCountdown(b?.status === 'held' ? b.holdUntil : null);
  const load = useCallback(() => api(path).then(setB, (e) => setError(e.message)), [path]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!b) return;
    const page = `/booking/${id}/${sig}`;
    if (b.status === 'confirmed') remember({ path: page, startsAt: b.startsAt, service: `${b.service} with ${b.staff}` });
    else forget(page);
  }, [b]);

  // Coming back from Stripe, its confirmation can arrive a moment after the customer.
  const confirming = b?.status === 'held' && params.has('paid');
  useEffect(() => {
    if (!confirming) return;
    const t = setInterval(load, 1500);
    return () => clearInterval(t);
  }, [confirming, load]);
  useEffect(() => { if (b?.status === 'held' && left === 0) void load(); }, [left === 0]);

  async function act(action: string, body: object, message: string) {
    setBusy(true);
    setError('');
    try {
      await api(`${path}/${action}`, body);
      await load();
      setMode('view');
      setSlot(null);
      setDone(message);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  if (!b) return <Frame><p className={error ? 'error' : 'soft'} role={error ? 'alert' : 'status'}>{error || 'Finding your booking…'}</p></Frame>;
  const fresh = b.status === 'confirmed' && (params.has('new') || params.has('paid')) && !done;
  const title = {
    held: confirming ? 'Confirming your payment…' : 'Almost booked', confirmed: `See you ${/Today|Tomorrow/.test(f.nearDay(b.startsAt)) ? f.nearDay(b.startsAt).toLowerCase() : `on ${f.longDay(b.startsAt).split(' ')[0]}`}`,
    completed: 'Thanks for coming', no_show: 'We missed you', cancelled: 'Booking cancelled', expired: 'This hold ran out',
  }[b.status as string];
  const money = { paid: '', refunded: `Your ${f.money(b.deposit)} deposit has been refunded.`, refund_due: `Your ${f.money(b.deposit)} deposit is on its way back.`, void: 'You weren’t charged.', pending: '' }[b.payment as string] ?? '';
  const ended = ['cancelled', 'expired'].includes(b.status);
  const lastFree = new Date(+new Date(b.startsAt) - f.noticeHours * 3_600_000);
  const total = +new Date(b.startsAt) - Date.now();
  const free = Math.max(0, Math.min(1, (+lastFree - Date.now()) / total));
  const stamp = (d: string) => new Date(d).toISOString().replace(/[-:]|\.\d+/g, '');
  const google = `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: 'TEMPLATE', text: `${b.service} with ${b.staff}`, dates: `${stamp(b.startsAt)}/${stamp(b.endsAt)}`, details: `${f.shop.name}, reference ${b.ref}` })}`;

  return (
    <Frame stage={fresh ? 3 : undefined}>
      {fresh && <Petals />}
      <div className="duo">
        <Ticket service={b.service} minutes={b.minutes} staff={{ id: b.staffId, name: b.staff }} start={b.startsAt} price={b.price} deposit={b.deposit} paid={b.payment === 'paid'} code={b.ref} name={b.name} faded={ended} />
        <div>
          <h1>{title}</h1>
          {done && <p className="good" role="status">{done}</p>}
          {fresh && <p className="lead">You’re booked in with {b.staff}. Keep this page to change or cancel later. This device remembers it too.</p>}
          {ended && money && <p className="lead">{money}</p>}

          {mode === 'view' && (
            <>
              {b.payUrl && !confirming && (
                <div className="hold"><p><span>This time is yours for</span><b className="clock">{text}</b></p><div className="bar" aria-hidden="true"><i style={{ width: `${Math.min(100, (left / (f.holdMinutes * 60)) * 100)}%` }} /></div></div>
              )}
              <div className="actions">
                {b.payUrl && !confirming && <a className="btn" href={b.payUrl}>Pay the deposit</a>}
                {b.status === 'confirmed' && <><a className="btn" href={`/api${path}/calendar.ics`}><Icon name="calendar" />Add to calendar</a><a className="btn quiet" href={google} target="_blank" rel="noreferrer">Google Calendar</a></>}
                {ended && <Link className="btn" to="/">Book another time</Link>}
              </div>
              {b.status === 'confirmed' && b.deposit > 0 && total > 0 && (
                <div className="policy">
                  <h2>If your plans change</h2>
                  {free > 0 ? (
                    <>
                      <div className="line" style={{ '--free': `${Math.round(Math.max(0.12, Math.min(0.88, free)) * 100)}%` } as any} aria-hidden="true"><i /><i /></div>
                      <p className="ends"><span><b>Free until {f.nearDay(lastFree)}, {f.time(lastFree)}</b><br />Move it, or cancel for a full refund</span><span>After that<br />we keep the deposit</span></p>
                    </>
                  ) : <p>It’s less than {f.noticeHours} hours away, so the time can’t be moved and the deposit isn’t refundable.</p>}
                </div>
              )}
              {(b.canMove || (b.canCancel && !confirming)) && (
                <div className="actions">
                  {b.canMove && <button className="btn quiet" onClick={() => { setMode('move'); setDone(''); }}>Change the time</button>}
                  {b.canCancel && !confirming && <button className="btn quiet" onClick={() => { setMode('cancel'); setDone(''); }}>{b.status === 'held' ? 'Release this time' : 'Cancel'}</button>}
                </div>
              )}
            </>
          )}
          {mode === 'cancel' && (
            <div className="confirm" role="group" aria-label="Cancel this booking">
              <p className="lead">{b.status === 'held' ? 'Release this time? You haven’t paid anything.' : b.refundable ? `Cancel this booking? Your ${f.money(b.deposit)} deposit will be refunded.` : `Cancel this booking? It’s less than ${f.noticeHours} hours away, so the ${f.money(b.deposit)} deposit isn’t refundable.`}</p>
              <div className="actions">
                <button className="btn danger" disabled={busy} onClick={() => act('cancel', {}, b.status === 'held' ? 'The time is released.' : 'Your booking is cancelled.')}>{busy ? 'One moment…' : b.status === 'held' ? 'Release it' : 'Cancel booking'}</button>
                <button className="btn quiet" onClick={() => setMode('view')}>Keep it</button>
              </div>
            </div>
          )}
          {mode === 'move' && (
            <div className="confirm">
              <h2>Pick a new time with {b.staff}</h2>
              <SlotPicker query={b.startsAt} value={slot} onPick={setSlot} load={(from, days) => api(`${path}/slots?from=${from}&days=${days}`)} />
              <div className="actions">
                <button className="btn" disabled={!slot || busy} onClick={() => act('move', { start: slot!.start }, 'Your new time is booked.')}>{busy ? 'Moving…' : slot ? `Move to ${f.nearDay(slot.start)}, ${f.time(slot.start)}` : 'Pick a time'}</button>
                <button className="btn quiet" onClick={() => { setMode('view'); setSlot(null); }}>Keep my time</button>
              </div>
            </div>
          )}
          {error && <p className="error" role="alert">{error}</p>}

          {b.emails.length > 0 && mode === 'view' && (
            <section className="mails">
              <h2>Emails the customer would get</h2>
              <p className="soft">The demo writes real emails but doesn’t send them.</p>
              {b.emails.map((m: any) => <details key={m.id}><summary>{m.subject}</summary><pre>{m.body}</pre></details>)}
            </section>
          )}
        </div>
      </div>
    </Frame>
  );
}

/** Marigold petals fall once when a booking is made. */
function Petals() {
  const [show, setShow] = useState(true);
  useEffect(() => { const t = setTimeout(() => setShow(false), 4500); return () => clearTimeout(t); }, []);
  if (!show) return null;
  return <div className="petals" aria-hidden="true">{Array.from({ length: 28 }, (_, i) => <i key={i} style={{ left: `${(i * 37) % 100}%`, '--d': `${((i * 53) % 90) / 60}s`, '--x': `${((i * 29) % 160) - 80}px`, '--r': `${((i * 97) % 700) - 200}deg` } as any} />)}</div>;
}
