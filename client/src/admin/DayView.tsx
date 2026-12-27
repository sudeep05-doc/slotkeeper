import { useRef, useState, type PointerEvent } from 'react';
import { Face } from '../Art';
import { minutesText, useFormat } from '../format';
import { atMinute } from './Admin';

export interface Item {
  id: string; ref: string; staffId: number; serviceId: number | null; status: string; startsAt: string; endsAt: string; busyUntil: string;
  name: string; email: string; phone: string; note: string; price: number; deposit: number; service: string; payment: string | null;
}
const SCALE = 1.8; // pixels per minute
const LABEL: Record<string, string> = { held: 'Paying now', confirmed: '', completed: 'Done', no_show: 'Missed', blocked: '' };

interface Props {
  day: string;
  items: Item[];
  staff: { id: number; name: string; title: string }[];
  hours: { staffId: number; weekday: number; opens: number; closes: number }[];
  load: { id: number; booked: number; open: number }[];
  openId: string | null;
  onOpen: (id: string) => void;
  /** Clicking a free part of the diary */
  onEmpty: (staffId: number, minute: number) => void;
  onMove: (b: Item, start: string, staffId: number) => Promise<boolean>;
}

export function DayView({ day, items, staff, hours, load, openId, onOpen, onEmpty, onMove }: Props) {
  const f = useFormat();
  const grid = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ b: Item; grab: number; at: number; staffId: number; moved: boolean; x: number; y: number } | null>(null);
  const suppress = useRef(false);
  const weekday = new Date(`${day}T00:00Z`).getUTCDay() || 7;
  const mins = items.flatMap((b) => [f.minuteOfDay(b.startsAt), f.minuteOfDay(b.startsAt) + (+new Date(b.endsAt) - +new Date(b.startsAt)) / 60_000]);
  const edges = [...hours.flatMap((h) => [h.opens, h.closes]), ...mins];
  const top = edges.length ? Math.floor(Math.min(...edges) / 60) * 60 : 540;
  const bottom = edges.length ? Math.min(1440, Math.ceil(Math.max(...edges) / 60) * 60) : 1080;
  const now = f.today() === day ? f.minuteOfDay(new Date()) : -1;

  const where = (e: PointerEvent, grab: number) => {
    const columns = [...grid.current!.querySelectorAll<HTMLElement>('.lane')];
    const lane = columns.find((c) => { const r = c.getBoundingClientRect(); return e.clientX >= r.left && e.clientX < r.right; });
    const y = e.clientY - columns[0]!.getBoundingClientRect().top - grab;
    return { at: Math.max(top, Math.min(bottom - 15, top + Math.round(y / SCALE / 15) * 15)), staffId: lane ? Number(lane.dataset.staff) : null };
  };
  const down = (e: PointerEvent<HTMLButtonElement>, b: Item) => {
    // Touch scrolls the page instead. On a phone, bookings move from the details panel.
    if (e.pointerType === 'touch' || e.button !== 0 || b.status !== 'confirmed' || +new Date(b.startsAt) < Date.now()) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ b, grab: e.clientY - e.currentTarget.getBoundingClientRect().top, at: f.minuteOfDay(b.startsAt), staffId: b.staffId, moved: false, x: e.clientX, y: e.clientY });
  };
  const move = (e: PointerEvent) => {
    if (!drag || (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6)) return;
    const to = where(e, drag.grab);
    setDrag({ ...drag, at: to.at, staffId: to.staffId ?? drag.staffId, moved: true });
  };
  const up = async () => {
    if (!drag) return;
    suppress.current = drag.moved;
    setTimeout(() => { suppress.current = false; });
    if (drag.moved && (drag.at !== f.minuteOfDay(drag.b.startsAt) || drag.staffId !== drag.b.staffId)) await onMove(drag.b, atMinute(day, drag.at, f.shop.tz), drag.staffId);
    setDrag(null);
  };

  /** What each person is doing at this moment. Only makes sense for today. */
  const doing = (id: number) => {
    if (now < 0) return null;
    const at = Date.now();
    const mine = items.filter((b) => b.staffId === id && b.status !== 'held').sort((a, b) => +new Date(a.startsAt) - +new Date(b.startsAt));
    const current = mine.find((b) => +new Date(b.startsAt) <= at && +new Date(b.endsAt) > at);
    if (current) return `${current.name}, until ${f.time(current.endsAt)}`;
    const next = mine.find((b) => +new Date(b.startsAt) > at);
    if (next) return `Next: ${next.name}, ${f.time(next.startsAt)}`;
    return hours.some((h) => h.staffId === id && h.weekday === weekday && h.closes > now) ? 'Free until close' : 'Not working now';
  };

  return (
    <div className="dayview" ref={grid} style={{ '--people': staff.length } as any} {...(staff.length > 3 && { tabIndex: 0, role: 'region', 'aria-label': 'Diary, scrolls sideways' })}>
      <div className="lanes heads">
        <span />
        {staff.map((s) => {
          const l = load.find((x) => x.id === s.id)!;
          const share = l.open ? Math.min(100, Math.round((l.booked / l.open) * 100)) : 0;
          return (
            <div key={s.id} className="head">
              <Face id={s.id} name={s.name} size={44} />
              <span className="head-text"><b>{s.name}</b><span className="soft">{doing(s.id) ?? `${share}% booked`}</span></span>
              <span className="meter" role="meter" aria-label={`${s.name}, share of this week booked`} aria-valuenow={share} aria-valuemin={0} aria-valuemax={100} title={`${minutesText(Math.round(l.booked))} of ${minutesText(l.open)}`}><i style={{ width: `${share}%` }} /></span>
            </div>
          );
        })}
      </div>
      <div className="lanes" style={{ height: (bottom - top) * SCALE }}>
        <div className="clock-lane" aria-hidden="true">
          {Array.from({ length: (bottom - top) / 60 }, (_, i) => <span key={i} style={{ top: i * 60 * SCALE }}>{f.time(atMinute(day, top + i * 60, f.shop.tz)).replace(':00', '')}</span>)}
        </div>
        {staff.map((s) => (
          <div key={s.id} className="lane" data-staff={s.id} role="group" aria-label={s.name}
            onClick={(e) => { if ((e.target as HTMLElement).closest('.item') || suppress.current) return; onEmpty(s.id, Math.min(1365, top + Math.floor((e.clientY - e.currentTarget.getBoundingClientRect().top) / SCALE / 15) * 15)); }}>
            {hours.filter((h) => h.staffId === s.id && h.weekday === weekday).map((h) => <i key={h.opens} className="open-hours" style={{ top: (h.opens - top) * SCALE, height: (h.closes - h.opens) * SCALE }} />)}
            {now >= top && now <= bottom && <i className="now" style={{ top: (now - top) * SCALE }} />}
            {items.filter((b) => (drag?.b.id === b.id ? drag.staffId : b.staffId) === s.id).map((b) => {
              const moving = drag?.b.id === b.id && drag.moved;
              const at = moving ? drag.at : f.minuteOfDay(b.startsAt);
              const long = (+new Date(b.endsAt) - +new Date(b.startsAt)) / 60_000;
              const time = f.time(moving ? atMinute(day, at, f.shop.tz) : b.startsAt);
              return (
                <button key={b.id} className={`item ${b.status} ${moving ? 'moving' : ''}`} aria-pressed={openId === b.id} style={{ top: (at - top) * SCALE, height: long * SCALE - 3 }}
                  onPointerDown={(e) => down(e, b)} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)}
                  onClick={() => { if (!suppress.current) onOpen(b.id); }}>
                  <b>{b.name}</b>
                  <span>{time}{b.status !== 'blocked' && `, ${b.service}`}</span>
                  {LABEL[b.status] && <em>{LABEL[b.status]}</em>}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <p className="soft hint"><span className="mouse">Drag a booking to move it. Click an empty space to block it.</span><span className="finger">Tap a booking to change it, or an empty space to block it.</span></p>
      {!hours.some((h) => h.weekday === weekday) && <p className="soft">The studio is closed on this day.</p>}
    </div>
  );
}
