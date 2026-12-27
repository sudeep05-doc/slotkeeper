import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, ApiError, useLive, type Day, type Slot } from '../api';
import { Face, Icon, Portrait } from '../Art';
import { minutesText, useFormat } from '../format';
import { Frame } from '../Frame';
import { recall } from '../saved';
import { SlotPicker } from '../SlotPicker';
import { Ticket } from '../Ticket';

type Step = 'service' | 'time' | 'confirm';

export function Book() {
  const f = useFormat();
  const go = useNavigate();
  const [params, setParams] = useSearchParams();
  const [serviceId, setServiceId] = useState<number | null>(null);
  const [staffId, setStaffId] = useState(0);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [next, setNext] = useState<Record<number, Slot | null>>({});
  const [notice, setNotice] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved] = useState(recall);
  const sending = useRef(false);
  const key = useRef('');
  const moved = useRef(false);
  const service = f.services.find((s) => s.id === serviceId) ?? null;
  const person = f.staff.find((s) => s.id === staffId) ?? null;
  const team = f.staff.filter((s) => !service || s.services.includes(service.id));

  // The studio can change things while someone is choosing.
  const version = service ? `${service.id}/${service.price}/${service.deposit}/${service.minutes}` : '';
  const seen = useRef('');
  useEffect(() => {
    if (serviceId && !service) { setServiceId(null); setSlot(null); setNotice('That service isn’t offered any more. Please pick another.'); }
    if (staffId && !person) setStaffId(0);
    if (service && slot && seen.current !== version && seen.current.startsWith(`${service.id}/`)) setError(new ApiError('The studio just updated this service. Check the new details, then continue.', 'changed'));
    seen.current = version;
  }, [version, person]);

  // The step lives in the address, so the phone's back button goes back one step.
  const asked = params.get('step') as Step | null;
  const step: Step = !service ? 'service' : asked === 'confirm' && slot ? 'confirm' : asked === 'time' || asked === 'confirm' ? 'time' : 'service';
  const show = (s: Step, replace = false) => { moved.current = true; setParams(s === 'service' ? {} : { step: s }, { replace }); };
  useEffect(() => {
    if (!moved.current) return;
    const el = document.getElementById(`step-${step}`);
    el?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    el?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }, [step]);

  const loadNext = () => { api('/next').then((r) => setNext(Object.fromEntries(r.next.map((n: any) => [n.serviceId, n.slot]))), () => {}); };
  useEffect(loadNext, []);

  const lose = (message: string) => { setSlot(null); setNotice(message); show('time', true); };
  useLive(async () => {
    loadNext();
    if (step !== 'confirm' || !slot || !service || sending.current) return;
    const { days } = await api<{ days: Day[] }>(`/slots?service=${service.id}&staff=${staffId}&from=${f.dayOf(slot.start)}&days=1`).catch(() => ({ days: [] as Day[] }));
    if (days[0] && !days[0].slots.some((s) => s.start === slot.start) && !sending.current) lose(`${f.time(slot.start)} is no longer free. Here’s what’s left.`);
  });

  const pickService = (id: number) => {
    if (id !== serviceId) setSlot(null);
    setServiceId(id);
    if (staffId && !person?.services.includes(id)) setStaffId(0);
    setNotice('');
    show('time');
  };
  const pickSlot = (s: Slot | null) => {
    setSlot(s);
    if (!s) return;
    setNotice('');
    setError(null);
    key.current = crypto.randomUUID();
    show('confirm');
  };
  const quick = f.services[0] && next[f.services[0].id];
  const takeQuick = () => { setServiceId(f.services[0]!.id); setStaffId(0); pickSlot(quick!); };

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!slot || !service || sending.current) return;
    const data = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const b = await api('/bookings', {
        serviceId: service.id, staffId, start: slot.start, requestKey: key.current, expect: { price: service.price, deposit: service.deposit, minutes: service.minutes },
        ...(f.demo ? { name: 'Demo guest', email: 'guest@example.com' } : { name: data.name, email: data.email, phone: data.phone, note: data.note }),
      });
      if (!b.payUrl) go(`/booking/${b.id}/${b.sig}?new=1`);
      else if (b.payUrl.startsWith('/')) go(b.payUrl);
      else location.href = b.payUrl;
    } catch (err) {
      sending.current = false;
      setBusy(false);
      const problem = err as ApiError;
      if (problem.code === 'taken') lose(problem.message);
      else {
        setError(problem);
        if (['changed', 'no_service'].includes(problem.code)) f.reload();
      }
    }
  }

  const lastFree = slot && new Date(+new Date(slot.start) - f.noticeHours * 3_600_000);
  const canStillCancel = lastFree && +lastFree > Date.now();

  const hero = (
    <section className="hero">
      <div className="hero-in">
        <div className="hero-text">
          <h1>Good hair, booked in a minute.</h1>
          <p>Pick a service, pick a time, and a small deposit holds your chair.</p>
          <div className="actions">
            <button className="btn" onClick={() => { moved.current = true; document.getElementById(`step-${step}`)?.scrollIntoView({ behavior: 'smooth' }); }}>Book a visit</button>
            {quick && <button className="btn quiet" onClick={takeQuick}><Icon name="clock" />Next free cut: {f.nearDay(quick.start)}, {f.time(quick.start)}</button>}
          </div>
        </div>
        <Portrait />
      </div>
    </section>
  );

  return (
    <Frame hero={hero}>
      {saved && (
        <Link to={saved.path} className="saved"><Icon name="calendar" size={26} /><span><b>You’re booked for {f.nearDay(saved.startsAt)}, {f.time(saved.startsAt)}</b>{saved.service}</span><span className="go"><span>View or change</span><Icon name="right" /></span></Link>
      )}
      <div className="booking">
        <div className="steps">
          <StepBox id="service" n={1} title="What would you like?" open={step === 'service'} done={step !== 'service' && service ? <><b>{service.name}</b>{f.money(service.price)}</> : null} onEdit={() => show('service')}>
            {step === 'service' && notice && <p className="notice" role="alert">{notice}</p>}
            {!f.services.length && <p>Online booking is closed for the moment. Please check back soon.</p>}
            <div className="services">
              {f.services.map((s) => (
                <button key={s.id} className="service" aria-pressed={s.id === serviceId} onClick={() => pickService(s.id)}>
                  <span className="service-name">{s.name}</span>
                  <span className="service-price">{f.money(s.price)}</span>
                  <span className="soft">{s.about}</span>
                  <span className="service-meta"><span>{minutesText(s.minutes)}</span>{next[s.id] && <span className="soonest">Next: {f.nearDay(next[s.id]!.start)}, {f.time(next[s.id]!.start)}</span>}</span>
                  <Icon name="right" />
                </button>
              ))}
            </div>
          </StepBox>

          <StepBox id="time" n={2} title="When, and with whom?" open={step === 'time'} done={step === 'confirm' && slot ? <><b>{f.nearDay(slot.start)}, {f.time(slot.start)}</b>with {person?.name ?? 'anyone free'}</> : null} onEdit={() => show('time')}>
            {notice && <p className="notice" role="alert">{notice}</p>}
            <div className="people" role="radiogroup" aria-label="Who you’d like to see">
              {[{ id: 0, name: 'Anyone', title: 'Most times' }, ...team].map((p) => (
                <label key={p.id} className="person">
                  <input type="radio" name="staff" checked={p.id === staffId} onChange={() => { setStaffId(p.id); setSlot(null); }} />
                  <Face id={p.id} name={p.name} />
                  <span><b>{p.name}</b><span className="soft">{p.title}</span></span>
                </label>
              ))}
            </div>
            {service && <SlotPicker query={`${service.id}/${staffId}`} value={slot} onPick={pickSlot} load={(from, days) => api(`/slots?service=${service.id}&staff=${staffId}&from=${from}&days=${days}`)} />}
          </StepBox>

          <StepBox id="confirm" n={3} title="Check and pay" open={step === 'confirm'} done={null}>
            {service && slot && (
              <form onSubmit={submit}>
                <div className="phone-only"><Ticket service={service.name} minutes={service.minutes} staff={person} start={slot.start} price={service.price} deposit={service.deposit} /></div>
                {f.demo ? <p className="soft">In this demo you’re booked under a sample name, so there’s nothing to fill in.</p> : (
                  <div className="fields">
                    <label>Name<input name="name" required maxLength={80} autoComplete="name" /></label>
                    <label>Email<input name="email" type="email" required maxLength={160} autoComplete="email" inputMode="email" /></label>
                    <label>Phone (optional)<input name="phone" type="tel" maxLength={30} autoComplete="tel" /></label>
                    <label>Anything we should know? (optional)<input name="note" maxLength={400} /></label>
                  </div>
                )}
                {service.deposit > 0 && (
                  <ul className="promises">
                    <li><Icon name="calendar" /><span>{canStillCancel ? <>Change or cancel for a full refund until <b>{f.longDay(lastFree)}, {f.time(lastFree)}</b>.</> : <>This visit is less than {f.noticeHours} hours away, so the deposit can’t be refunded if you cancel.</>}</span></li>
                    <li><Icon name="clock" /><span>We hold this time for {f.holdMinutes} minutes while you pay.</span></li>
                  </ul>
                )}
                {error && <p className="error" role="alert">{error.message}</p>}
                <button className="btn big" disabled={busy}>{busy ? 'Holding your time…' : service.deposit ? `Continue to pay ${f.money(service.deposit)}` : 'Book this visit'}</button>
              </form>
            )}
          </StepBox>
        </div>
        <aside className="side-ticket" aria-label="Your visit so far">
          <Ticket service={service?.name} minutes={service?.minutes} staff={person} start={slot?.start} price={service?.price} deposit={service?.deposit} />
        </aside>
      </div>
    </Frame>
  );
}

function StepBox({ id, n, title, open, done, onEdit, children }: { id: Step; n: number; title: string; open: boolean; done: ReactNode; onEdit?: () => void; children: ReactNode }) {
  return (
    <section id={`step-${id}`} className={`step ${open ? 'open' : done ? 'done' : 'later'}`} aria-labelledby={`title-${id}`}>
      <div className="step-head">
        <i className="num" aria-hidden="true">{done ? <Icon name="check" size={18} /> : n}</i>
        <h2 id={`title-${id}`} tabIndex={-1}>{title}</h2>
        {done && <p>{done}</p>}
        {done && <button className="link" onClick={onEdit}>Change<span className="sr"> {title}</span></button>}
      </div>
      {open && <div className="step-body">{children}</div>}
    </section>
  );
}
