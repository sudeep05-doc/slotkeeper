import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { useCountdown, useFormat } from '../format';
import { Frame } from '../Frame';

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
      go(back, { replace: true });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  if (!p) return <Frame><p className={error ? 'error' : 'soft'} role={error ? 'alert' : undefined}>{error || 'Opening the test checkout…'}</p></Frame>;
  const open = p.open && left > 0;
  return (
    <Frame>
      <form className="panel narrow" onSubmit={pay}>
        <span className="tag">Test checkout</span>
        <h1>{f.money(p.amount)}</h1>
        <p>Deposit for {p.service} at {p.shop}</p>
        {open ? (
          <>
            <p className="notice">Your time is held for <b className="clock">{text}</b></p>
            <fieldset>
              <legend>Choose a test card</legend>
              <label className="card-choice"><input type="radio" name="card" checked={card === 'works'} onChange={() => setCard('works')} /><b>Card that works</b><span className="soft">ends 4242</span></label>
              <label className="card-choice"><input type="radio" name="card" checked={card === 'declined'} onChange={() => setCard('declined')} /><b>Card that’s declined</b><span className="soft">ends 0002</span></label>
            </fieldset>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="btn" disabled={busy}>{busy ? 'Paying…' : `Pay ${f.money(p.amount)}`}</button>
            <p className="soft">No real card is used and no money moves.</p>
          </>
        ) : (
          <p className="notice">This checkout is closed. If your time ran out, nothing was charged.</p>
        )}
        <Link to={p.back}>{open ? 'Go back without paying' : 'See the booking'}</Link>
      </form>
    </Frame>
  );
}
