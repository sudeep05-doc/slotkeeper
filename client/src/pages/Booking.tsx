import { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, type Slot } from '../api';
import { useCountdown, useFormat } from '../format';
import { Frame } from '../Frame';
import { SlotPicker } from '../SlotPicker';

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

  if (!b) return <Frame><p className={error ? 'error' : 'soft'} role={error ? 'alert' : undefined}>{error || 'Finding your booking…'}</p></Frame>;
  const title = {
    held: confirming ? 'Confirming your payment…' : 'Almost booked', confirmed: 'You’re booked in', completed: 'Thanks for coming', no_show: 'We missed you',
    cancelled: 'Booking cancelled', expired: 'This hold ran out',
  }[b.status as string];

  return (
    <Frame>
      <div className="panel ticket">
        <h1>{title}</h1>
        {done && <p className="good" role="status">{done}</p>}
        <p className="when"><b>{f.time(b.startsAt)}</b>{f.longDay(b.startsAt)}</p>
        <dl>
          <div><dt>Service</dt><dd>{b.service}</dd></div>
          <div><dt>With</dt><dd>{b.staff}</dd></div>
          <div><dt>Name</dt><dd>{b.name}</dd></div>
          <div><dt>Reference</dt><dd>{b.ref}</dd></div>
          {b.deposit > 0 && <div><dt>Deposit</dt><dd>{f.money(b.deposit)}, {({ paid: 'paid', refunded: 'refunded', refund_due: 'refund on its way', pending: 'not paid yet', void: 'not charged' } as any)[b.payment] ?? 'not charged'}</dd></div>}
          {['confirmed'].includes(b.status) && <div><dt>Pay on the day</dt><dd>{f.money(b.price - b.deposit)}</dd></div>}
        </dl>

        {mode === 'view' && (
          <div className="actions">
            {b.payUrl && !confirming && <><p className="notice">Held for <b className="clock">{text}</b></p><a className="btn" href={b.payUrl}>Pay the deposit</a></>}
            {b.status === 'confirmed' && <a className="btn quiet" href={`/api${path}/calendar.ics`}>Add to calendar</a>}
            {b.canMove && <button className="btn quiet" onClick={() => { setMode('move'); setDone(''); }}>Change the time</button>}
            {b.canCancel && !confirming && <button className="btn quiet" onClick={() => { setMode('cancel'); setDone(''); }}>Cancel</button>}
            {['cancelled', 'expired'].includes(b.status) && <Link className="btn" to="/">Book another time</Link>}
          </div>
        )}
        {mode === 'cancel' && (
          <div className="confirm" role="group" aria-label="Cancel this booking">
            <p>{b.status === 'held' ? 'Release this time? You haven’t paid anything.' : b.refundable ? `Cancel this booking? Your ${f.money(b.deposit)} deposit will be refunded.` : `Cancel this booking? It’s less than ${f.noticeHours} hours away, so the ${f.money(b.deposit)} deposit isn’t refundable.`}</p>
            <div className="actions">
              <button className="btn danger" disabled={busy} onClick={() => act('cancel', {}, 'Your booking is cancelled.')}>{busy ? 'Cancelling…' : 'Cancel booking'}</button>
              <button className="btn quiet" onClick={() => setMode('view')}>Keep it</button>
            </div>
          </div>
        )}
        {mode === 'move' && (
          <div className="confirm">
            <h2>Pick a new time with {b.staff}</h2>
            <SlotPicker query={b.startsAt} value={slot} onPick={setSlot} load={(from, days) => api(`${path}/slots?from=${from}&days=${days}`)} />
            <div className="actions">
              <button className="btn" disabled={!slot || busy} onClick={() => act('move', { start: slot!.start }, 'Your new time is booked.')}>{busy ? 'Moving…' : slot ? `Move to ${f.time(slot.start)}, ${f.longDay(slot.start)}` : 'Pick a time'}</button>
              <button className="btn quiet" onClick={() => { setMode('view'); setSlot(null); }}>Keep my time</button>
            </div>
          </div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </div>

      {b.emails.length > 0 && (
        <section className="mails">
          <h2>Emails the customer would get</h2>
          <p className="soft">The demo writes real emails but doesn’t send them.</p>
          {b.emails.map((m: any) => <details key={m.id}><summary>{m.subject}</summary><pre>{m.body}</pre></details>)}
        </section>
      )}
    </Frame>
  );
}
