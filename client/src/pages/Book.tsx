import { useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError, type Slot } from '../api';
import { minutesText, useFormat } from '../format';
import { Frame } from '../Frame';
import { SlotPicker } from '../SlotPicker';

export function Book() {
  const f = useFormat();
  const go = useNavigate();
  const [service, setService] = useState(f.services[0]!);
  const [staffId, setStaffId] = useState(0);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const key = useRef(crypto.randomUUID());
  const team = f.staff.filter((s) => s.services.includes(service.id));
  const person = f.staff.find((s) => s.id === staffId);

  const pick = (s: Slot | null) => {
    if (sending.current) return;
    setSlot(s);
    if (s) setNotice('');
    setError(null);
    key.current = crypto.randomUUID();
  };
  const choose = (id: number) => {
    const next = f.services.find((s) => s.id === id)!;
    setService(next);
    if (staffId && !f.staff.find((s) => s.id === staffId)!.services.includes(id)) setStaffId(0);
    pick(null);
  };

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!slot || sending.current) return;
    const data = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const b = await api('/bookings', {
        serviceId: service.id, staffId, start: slot.start, requestKey: key.current,
        ...(f.demo ? { name: 'Demo guest', email: 'guest@example.com' } : { name: data.name, email: data.email, phone: data.phone, note: data.note }),
      });
      if (!b.payUrl) go(`/booking/${b.id}/${b.sig}`);
      else if (b.payUrl.startsWith('/')) go(b.payUrl);
      else location.href = b.payUrl;
    } catch (err) {
      sending.current = false;
      setBusy(false);
      const problem = err as ApiError;
      if (problem.code === 'taken') {
        pick(null);
        setNotice(problem.message);
      } else setError(problem);
    }
  }

  return (
    <Frame>
      <div className="intro">
        <h1>Good hair, booked in a minute.</h1>
        <p>Choose a service and a time. A small deposit holds it, and you can change your mind for free until {f.noticeHours} hours before.</p>
      </div>
      <div className="booking">
        <div className="steps">
          <section>
            <h2>What would you like?</h2>
            <div className="services">
              {f.services.map((s) => (
                <label key={s.id} className="service">
                  <input type="radio" name="service" checked={s.id === service.id} onChange={() => choose(s.id)} />
                  <span className="service-name">{s.name}</span>
                  <span className="service-price">{f.money(s.price)}</span>
                  <span className="soft">{s.about} {minutesText(s.minutes)}.</span>
                </label>
              ))}
            </div>
          </section>
          <section>
            <h2>With whom?</h2>
            <div className="people">
              {[{ id: 0, name: 'Anyone', title: 'Most times to choose from' }, ...team].map((p) => (
                <label key={p.id} className="person">
                  <input type="radio" name="staff" checked={p.id === staffId} onChange={() => { setStaffId(p.id); pick(null); }} />
                  <b>{p.name}</b>
                  <span className="soft">{p.title}</span>
                </label>
              ))}
            </div>
          </section>
          <section>
            <h2>When?</h2>
            <SlotPicker query={`${service.id}/${staffId}`} value={slot} onPick={pick}
              load={(from, days) => api(`/slots?service=${service.id}&staff=${staffId}&from=${from}&days=${days}`)}
              onLost={(s) => setNotice(`${f.time(s.start)} was just taken by someone else. Please pick another time.`)} />
          </section>
        </div>

        <aside className="summary" aria-label="Your appointment">
          <h2>Your appointment</h2>
          <p className="when" aria-live="polite">
            {slot ? <><b>{f.time(slot.start)}</b>{f.longDay(slot.start)}</> : <span className="empty">Pick a time to continue</span>}
          </p>
          {notice && <p className="notice" role="alert">{notice}</p>}
          <dl>
            <div><dt>{service.name}</dt><dd>{f.money(service.price)}</dd></div>
            <div><dt>With</dt><dd>{person?.name ?? 'Anyone'}</dd></div>
            <div className="due"><dt>Deposit now</dt><dd>{f.money(service.deposit)}</dd></div>
            <div><dt>Pay on the day</dt><dd>{f.money(service.price - service.deposit)}</dd></div>
          </dl>
          <form onSubmit={submit}>
            {slot && (f.demo ? (
              <p className="soft">This demo books under a sample name, so there’s nothing to fill in.</p>
            ) : (
              <>
                <label>Name<input name="name" required maxLength={80} autoComplete="name" /></label>
                <label>Email<input name="email" type="email" required maxLength={160} autoComplete="email" /></label>
                <label>Phone (optional)<input name="phone" type="tel" maxLength={30} autoComplete="tel" /></label>
                <label>Anything we should know? (optional)<textarea name="note" rows={2} maxLength={400} /></label>
              </>
            ))}
            {error && <p className="error" role="alert">{error.message}</p>}
            <button className="btn" disabled={!slot || busy}>{busy ? 'Holding your time…' : service.deposit ? 'Hold it and pay the deposit' : 'Book it'}</button>
            {service.deposit > 0 && <p className="soft">We’ll hold your time for {f.holdMinutes} minutes while you pay.</p>}
          </form>
        </aside>
      </div>
    </Frame>
  );
}
