import { useEffect, useRef, useState } from 'react';
import { api, type Slot } from '../api';
import { Icon } from '../Art';
import { useFormat } from '../format';
import type { Item } from './DayView';

export function Details({ b, staff, act, onClose }: { b: Item; staff: { id: number; name: string }[]; act: (w: Promise<unknown>, t: string) => Promise<boolean>; onClose: () => void }) {
  const f = useFormat();
  const [asking, setAsking] = useState(false);
  const [day, setDay] = useState(f.dayOf(b.startsAt));
  const [who, setWho] = useState(b.staffId);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [start, setStart] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const begun = +new Date(b.startsAt) <= Date.now();
  const movable = b.status === 'confirmed' && !begun;
  useEffect(() => heading.current?.focus(), []);
  useEffect(() => {
    if (!movable) return;
    let stale = false;
    setSlots(null);
    setStart('');
    api(`/admin/slots?service=${b.serviceId}&staff=${who}&from=${day}&days=1&ignore=${b.id}`).then((r) => !stale && setSlots(r.days[0].slots), () => !stale && setSlots([]));
    return () => { stale = true; };
  }, [day, who, b.startsAt, movable]);
  const status = (s: string, text: string) => act(api(`/admin/bookings/${b.id}/status`, { status: s }), text);

  if (b.status === 'blocked') {
    return (
      <aside className="side" aria-label="Blocked time">
        <div className="side-top"><h2 tabIndex={-1} ref={heading}>{b.name}</h2><button className="shut" aria-label="Close" onClick={onClose}><Icon name="close" /></button></div>
        <p>{f.time(b.startsAt)} to {f.time(b.endsAt)}</p>
        <button className="btn quiet" onClick={async () => { if (await act(api(`/admin/blocks/${b.id}`, undefined, 'DELETE'), 'Time opened again')) onClose(); }}>Open this time again</button>
      </aside>
    );
  }
  return (
    <aside className="side" aria-label={`Booking for ${b.name}`}>
      <div className="side-top"><h2 tabIndex={-1} ref={heading}>{b.name}</h2><button className="shut" aria-label="Close" onClick={onClose}><Icon name="close" /></button></div>
      <p className="side-when"><b>{f.time(b.startsAt)}</b>{f.longDay(b.startsAt)}, until {f.time(b.endsAt)}</p>
      <dl>
        <div><dt>Service</dt><dd>{b.service}</dd></div>
        <div><dt>Deposit</dt><dd>{f.money(b.deposit)} {({ paid: 'paid', pending: 'being paid' } as any)[b.payment ?? ''] ?? ''}</dd></div>
        <div><dt>To pay</dt><dd>{f.money(b.price - (b.payment === 'paid' ? b.deposit : 0))}</dd></div>
        <div><dt>Email</dt><dd>{b.email}</dd></div>
        {b.phone && <div><dt>Phone</dt><dd>{b.phone}</dd></div>}
        {b.note && <div><dt>Note</dt><dd>{b.note}</dd></div>}
        <div><dt>Reference</dt><dd>{b.ref}</dd></div>
      </dl>
      {begun && ['confirmed', 'completed', 'no_show'].includes(b.status) && (
        <div className="actions">
          <button className="btn quiet" aria-pressed={b.status === 'completed'} onClick={() => status('completed', `${b.name} marked as done`)}>Done</button>
          <button className="btn quiet" aria-pressed={b.status === 'no_show'} onClick={() => status('no_show', `${b.name} marked as missed`)}>Missed</button>
        </div>
      )}
      {movable && (
        <form className="mover" onSubmit={(e) => { e.preventDefault(); void act(api(`/admin/bookings/${b.id}/move`, { start, staffId: who }), `${b.name} moved to ${f.time(start)}`).then((ok) => ok && onClose()); }}>
          <h3>Move it</h3>
          <label>Day<input type="date" value={day} min={f.today()} onChange={(e) => e.target.value && setDay(e.target.value)} /></label>
          <label>With<select value={who} onChange={(e) => setWho(Number(e.target.value))}>{staff.filter((s) => s.id === b.staffId || f.staff.find((x) => x.id === s.id)?.services.includes(b.serviceId!)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label>Time<select value={start} onChange={(e) => setStart(e.target.value)} disabled={!slots?.length}><option value="">{!slots ? 'Checking…' : slots.length ? 'Choose a time' : 'Nothing free'}</option>{slots?.map((s) => <option key={s.start} value={s.start}>{f.time(s.start)}</option>)}</select></label>
          <button className="btn" disabled={!start}>Move booking</button>
        </form>
      )}
      {['held', 'confirmed'].includes(b.status) && (asking ? (
        <div className="confirm">
          <p>Cancel {b.name}’s booking?{b.payment === 'paid' && ` Their ${f.money(b.deposit)} deposit will be refunded.`}</p>
          <div className="actions"><button className="btn danger" onClick={async () => { if (await status('cancelled', `${b.name}’s booking is cancelled`)) onClose(); }}>Cancel booking</button><button className="btn quiet" onClick={() => setAsking(false)}>Keep it</button></div>
        </div>
      ) : <button className="btn quiet" onClick={() => setAsking(true)}>Cancel booking</button>)}
    </aside>
  );
}
