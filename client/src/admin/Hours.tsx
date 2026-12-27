import { useState } from 'react';
import type { ApiError } from '../api';
import { Icon } from '../Art';
import { addDays, dayPart, minutesText, useFormat } from '../format';

export interface Shift { weekday: number; opens: number; closes: number }
interface Pause { from: number; to: number }
/** A day as people describe it: when work starts and ends, and the breaks between. */
interface Day { on: boolean; from: number; to: number; breaks: Pause[] }
export type Week = Day[];

const NAMES = [0, 1, 2, 3, 4, 5, 6].map((d) => dayPart(addDays('2024-01-01', d), { weekday: 'long' }));

function toWeek(shifts: Shift[]): Week {
  const week = NAMES.map((_, i): Day => {
    const mine = shifts.filter((s) => s.weekday === i + 1).sort((a, b) => a.opens - b.opens);
    if (!mine.length) return { on: false, from: 600, to: 1140, breaks: [] };
    const breaks = mine.slice(1).map((s, n) => ({ from: mine[n]!.closes, to: s.opens })).filter((b) => b.to > b.from);
    return { on: true, from: mine[0]!.opens, to: mine.at(-1)!.closes, breaks };
  });
  // A day off starts from the same hours as a working day, ready to switch on.
  const usual = week.find((d) => d.on);
  return usual ? week.map((d) => (d.on ? d : { ...structuredClone(usual), on: false })) : week;
}
const toShifts = (week: Week): Shift[] => week.flatMap((d, i) => {
  if (!d.on) return [];
  const edges = [d.from, ...[...d.breaks].sort((a, b) => a.from - b.from).flatMap((b) => [b.from, b.to]), d.to];
  return Array.from({ length: edges.length / 2 }, (_, n) => ({ weekday: i + 1, opens: edges[n * 2]!, closes: edges[n * 2 + 1]! }));
});
function trouble(d: Day): string {
  if (!d.on) return '';
  if (d.to <= d.from) return 'The day has to end after it starts.';
  let last = d.from;
  for (const b of [...d.breaks].sort((a, b) => a.from - b.from)) {
    if (b.to <= b.from) return 'A break has to end after it starts.';
    if (b.from <= last || b.to >= d.to) return d.breaks.length > 1 ? 'Breaks need to sit inside the day, with work between them.' : 'The break needs to sit inside the day.';
    last = b.to;
  }
  return '';
}

export function Hours({ name, saved, draft, onDraft, onSave }: { name: string; saved: Shift[]; draft?: Week; onDraft: (w: Week | null) => void; onSave: (s: Shift[]) => Promise<unknown> }) {
  const f = useFormat();
  const before = toWeek(saved);
  const week = draft ?? before;
  const [like, setLike] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const same = (a: Week, b: Week) => JSON.stringify(toShifts(a)) === JSON.stringify(toShifts(b));
  const set = (i: number, more: Partial<Day>) => {
    const next = week.map((d, n) => (n === i ? { ...d, ...more } : d));
    setError('');
    onDraft(same(next, before) && !next.some(trouble) ? null : next);
  };
  const working = week.filter((d) => d.on);
  const lo = Math.min(...working.map((d) => d.from), 600), hi = Math.max(...working.map((d) => d.to), 1140);
  const source = week[like]?.on ? like : week.findIndex((d) => d.on);
  const total = toShifts(week).reduce((n, s) => n + Math.max(0, s.closes - s.opens), 0);
  const time = (label: string, value: number, change: (n: number) => void, from = 0, to = 1440) => (
    <select aria-label={label} value={value} onChange={(e) => change(Number(e.target.value))}>
      {Array.from({ length: (to - from) / 15 + 1 }, (_, n) => from + n * 15).map((m) => <option key={m} value={m}>{m === 1440 ? 'Midnight' : f.clockHour(m)}</option>)}
    </select>
  );
  async function save() {
    setBusy(true);
    setError('');
    try {
      await onSave(toShifts(week));
      onDraft(null);
    } catch (e) {
      setError((e as ApiError).message);
    }
    setBusy(false);
  }

  return (
    <div className="week-edit">
      {week.map((d, i) => {
        const day = NAMES[i]!;
        const wrong = trouble(d);
        return (
          <div key={day} className={`day-edit ${d.on ? '' : 'off'}`} role="group" aria-label={day}>
            <label className="toggle"><input type="checkbox" role="switch" checked={d.on} onChange={(e) => set(i, { on: e.target.checked })} /><i aria-hidden="true" />{day}</label>
            {!d.on ? <p className="soft">Day off</p> : (
              <div className="spans">
                <div className="span">{time(`${day} starts`, d.from, (from) => set(i, { from }), 0, 1425)}<span>to</span>{time(`${day} ends`, d.to, (to) => set(i, { to }), 15)}</div>
                {d.breaks.map((b, n) => (
                  <div key={n} className="span break"><span>Break</span>
                    {time(`${day} break starts`, b.from, (from) => set(i, { breaks: d.breaks.map((x, m) => (m === n ? { ...x, from } : x)) }))}<span>to</span>
                    {time(`${day} break ends`, b.to, (to) => set(i, { breaks: d.breaks.map((x, m) => (m === n ? { ...x, to } : x)) }))}
                    <button type="button" className="shut" aria-label={`Remove ${day} break`} onClick={() => set(i, { breaks: d.breaks.filter((_, m) => m !== n) })}><Icon name="close" size={18} /></button>
                  </div>
                ))}
                {d.breaks.length < 3 && !wrong && d.to - (d.breaks.at(-1)?.to ?? d.from) >= 60 && (
                  <button type="button" className="link" onClick={() => { const a = d.breaks.at(-1)?.to ?? d.from; const mid = Math.floor((a + d.to) / 2 / 15) * 15; set(i, { breaks: [...d.breaks, { from: mid - 15, to: mid + 15 }] }); }}>Add a break<span className="sr"> on {day}</span></button>
                )}
                {wrong && <p className="error" role="alert">{wrong}</p>}
              </div>
            )}
            <div className="stretch" aria-hidden="true">{!wrong && toShifts([d]).map((s) => <i key={s.opens} style={{ left: `${((s.opens - lo) / (hi - lo)) * 100}%`, width: `${((s.closes - s.opens) / (hi - lo)) * 100}%` }} />)}</div>
          </div>
        );
      })}
      {working.length > 1 && (
        <div className="same">
          <label>Copy one day’s hours<select value={source} onChange={(e) => setLike(Number(e.target.value))}>{week.map((d, i) => d.on && <option key={i} value={i}>{NAMES[i]}</option>)}</select></label>
          <button type="button" className="btn quiet" disabled={Boolean(trouble(week[source]!))} onClick={() => { const next = week.map((d) => (d.on ? structuredClone(week[source]!) : d)); onDraft(same(next, before) ? null : next); }}>Use for every working day</button>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {draft && (
        <div className="save-bar">
          <p><b>Not saved.</b> {name} would work {minutesText(total)} a week.</p>
          <span className="actions"><button type="button" className="btn quiet" onClick={() => { onDraft(null); setError(''); }}>Undo</button><button type="button" className="btn" disabled={busy || week.some(trouble)} onClick={save}>{busy ? 'Saving…' : 'Save hours'}</button></span>
        </div>
      )}
    </div>
  );
}
