import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { Icon } from '../Art';
import { useCountdown, useFormat } from '../format';
import { Frame } from '../Frame';
import { Ticket } from '../Ticket';

/** The built-in stand-in for Stripe's test checkout. It never asks for a card number. */
export function Pay() {
  const { ref } = useParams();
  const f = useFormat();
  const go = useNavigate();
  const [p, setP] = useState<any>(null);
  const [error, setError] = useState('');
  const [card, setCard] = useState('works');
  const [busy, setBusy] = useState(false);
  const { left, text } = useCountdown(p?.holdUntil);
  useEffect(() => { api(`/demo-pay/${ref}`).then(setP, (e) => setError(e.message)); }, [ref]);

  async function pay(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { back } = await api(`/demo-pay/${ref}`, { card });
      go(`${back}?new=1`, { replace: true });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  if (!p) return <Frame stage={1}><p className={error ? 'error' : 'soft'} role={error ? 'alert' : 'status'}>{error || 'Opening the test checkout…'}</p></Frame>;
  const open = p.open && left > 0;
  return (
    <Frame stage={open ? 1 : undefined}>
      <div className="duo paying">
        <Ticket service={p.service} minutes={p.minutes} staff={p.staff} start={p.startsAt} price={p.price} deposit={p.amount} />
        {open ? (
          <form onSubmit={pay}>
            <h1>Pay {f.money(p.amount)} to hold your chair</h1>
            <div className="hold">
              <p><span>This time is yours for</span><b className="clock">{text}</b></p>
              <div className="bar" aria-hidden="true"><i style={{ width: `${Math.min(100, (left / (f.holdMinutes * 60)) * 100)}%` }} /></div>
            </div>
            <fieldset>
              <legend>Choose a test card</legend>
              <div className="test-cards">
                <label className="card-choice"><input type="radio" name="card" checked={card === 'works'} onChange={() => setCard('works')} /><b>Works</b><span>•••• 4242</span><i className="tick"><Icon name="check" /></i></label>
                <label className="card-choice bad"><input type="radio" name="card" checked={card === 'declined'} onChange={() => setCard('declined')} /><b>Gets declined</b><span>•••• 0002</span><i className="tick"><Icon name="check" /></i></label>
              </div>
            </fieldset>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="btn big" disabled={busy}>{busy ? 'Paying…' : `Pay ${f.money(p.amount)}`}</button>
            <p className="safe"><Icon name="lock" />Test checkout. No real card is used and no money moves.</p>
            <Link to={p.back}>Go back without paying</Link>
          </form>
        ) : (
          <div>
            <h1>This checkout is closed</h1>
            <p className="lead">If your time ran out, nothing was charged.</p>
            <Link className="btn" to={p.back}>See the booking</Link>
          </div>
        )}
      </div>
    </Frame>
  );
}
