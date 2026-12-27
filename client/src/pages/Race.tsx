import { useState } from 'react';
import { api } from '../api';
import { useFormat } from '../format';
import { Frame } from '../Frame';

export function Race() {
  const f = useFormat();
  const [state, setState] = useState<'ready' | 'running' | 'done'>('ready');
  const [r, setR] = useState<any>(null);
  const [error, setError] = useState('');
  async function run() {
    setState('running');
    setError('');
    setR(null);
    try {
      setR(await api('/demo/race', {}));
      setState('done');
    } catch (e) {
      setError((e as Error).message);
      setState('ready');
    }
  }
  const won = r?.results.filter((x: any) => x.won).length;
  return (
    <Frame>
      <div className="race-page">
        <div>
          <h1>Try to double-book it.</h1>
          <p className="lead">Press the button and 50 booking requests for the same time are sent together. However they arrive, only one can win.</p>
          <button className="btn big" onClick={run} disabled={state === 'running'}>{state === 'running' ? 'Racing…' : r ? 'Race again' : 'Send 50 requests'}</button>
          {error && <p className="error" role="alert">{error}</p>}
          <p className="race-result" role="status">
            {r && <><b>{won} booked, {50 - won} turned away.</b> Everyone wanted {f.time(r.start)} on {f.longDay(r.start)} with {f.staff.find((s) => s.id === r.staffId)?.name ?? 'one person'}. All 50 had an answer within {Math.max(...r.results.map((x: any) => x.ms))} ms, and the winning test booking was then removed.</>}
          </p>
        </div>
        <div className="race" aria-hidden="true">
          {Array.from({ length: 50 }, (_, i) => <i key={`${i}${Boolean(r)}`} className={r ? (r.results[i].won ? 'won' : 'lost') : ''} style={{ animationDelay: `${i * 12}ms` }} />)}
        </div>
      </div>
      <section className="why">
        <div>
          <h2>Why it holds</h2>
          <p>Many booking apps check that a time is free, then save the booking. Between those two moments someone else can do the same. Here the database has a rule that two bookings for one person can’t overlap, so it refuses the second one even if the app itself has a bug.</p>
        </div>
        <pre><code>{`EXCLUDE USING gist (
  staff_id WITH =,
  tstzrange(starts_at, busy_until) WITH &&
)`}</code></pre>
      </section>
    </Frame>
  );
}
