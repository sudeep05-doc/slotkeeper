import { useCallback, useEffect, useRef, useState } from 'react';
import { useLive, type Day, type Slot } from './api';
import { addDays, dayPart, useFormat } from './format';

interface Props {
  /** Changes when the times on offer would change, e.g. another service */
  query: string;
  load: (from: string, days: number) => Promise<{ days: Day[] }>;
  value: Slot | null;
  onPick: (slot: Slot | null) => void;
  /** Called when someone else takes the time that was picked */
  onLost?: (slot: Slot) => void;
}

export function SlotPicker({ query, load, value, onPick, onLost }: Props) {
  const f = useFormat();
  const today = f.today();
  const [from, setFrom] = useState(today);
  const [days, setDays] = useState<Day[] | null>(null);
  const [chosen, setChosen] = useState('');
  const [error, setError] = useState('');
  const picked = useRef(value);
  picked.current = value;
  const request = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++request.current;
    try {
      const { days } = await load(from, 7);
      if (mine !== request.current) return;
      setError('');
      setDays(days);
      setChosen((c) => (days.some((d) => d.date === c && d.slots.length) ? c : (days.find((d) => d.slots.length)?.date ?? days[0]!.date)));
      const p = picked.current;
      const day = p && days.find((d) => d.date === f.dayOf(p.start));
      if (p && day) {
        const still = day.slots.find((s) => s.start === p.start);
        if (!still) {
          onPick(null);
          onLost?.(p);
        } else if (String(still.staff) !== String(p.staff)) onPick(still);
      }
    } catch (e) {
      if (mine === request.current) setError((e as Error).message);
    }
  }, [query, from]);

  useEffect(() => { void refresh(); }, [refresh]);
  useLive(refresh);

  const slots = days?.find((d) => d.date === chosen)?.slots ?? [];
  const parts = [
    ['Morning', slots.filter((s) => f.minuteOfDay(s.start) < 720)],
    ['Afternoon', slots.filter((s) => f.minuteOfDay(s.start) >= 720 && f.minuteOfDay(s.start) < 1020)],
    ['Evening', slots.filter((s) => f.minuteOfDay(s.start) >= 1020)],
  ] as const;

  return (
    <div className="picker">
      <div className="picker-top">
        <strong>{dayPart(from, { day: 'numeric', month: 'short' })} to {dayPart(addDays(from, 6), { day: 'numeric', month: 'short' })}</strong>
        <div className="arrows">
          <button type="button" onClick={() => setFrom(addDays(from, -7))} disabled={from <= today} aria-label="Earlier week">←</button>
          <button type="button" onClick={() => setFrom(addDays(from, 7))} disabled={from >= addDays(today, 53)} aria-label="Later week">→</button>
        </div>
      </div>
      <div className="days" role="group" aria-label="Day">
        {(days ?? Array.from({ length: 7 }, (_, i) => ({ date: addDays(from, i), slots: [] as Slot[] }))).map((d) => (
          <button type="button" key={d.date} className="day" aria-pressed={d.date === chosen} disabled={!d.slots.length} onClick={() => setChosen(d.date)}>
            <span>{dayPart(d.date, { weekday: 'short' })}</span>
            <b>{dayPart(d.date, { day: 'numeric' })}</b>
            <small>{!days ? '…' : d.slots.length ? `${d.slots.length} free` : 'None'}</small>
          </button>
        ))}
      </div>
      {error && <p className="error" role="alert">{error} <button type="button" className="link" onClick={() => void refresh()}>Try again</button></p>}
      {days && !slots.length && !error && <p className="soft">No times left this week. Try a later week or another person.</p>}
      {parts.filter(([, s]) => s.length).map(([name, list]) => (
        <div key={name} className="part">
          <h3>{name}</h3>
          <div className="times" role="group" aria-label={name}>
            {list.map((s) => (
              <button type="button" key={s.start} className="time" aria-pressed={value?.start === s.start} onClick={() => onPick(s)}>{f.time(s.start)}</button>
            ))}
          </div>
        </div>
      ))}
      {f.elsewhere && <p className="soft">Times are shown in the studio’s time zone ({f.shop.tz.replace('_', ' ')}).</p>}
    </div>
  );
}
