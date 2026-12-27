import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError, useLive } from '../api';
import { Face, Icon } from '../Art';
import { addDays, dayPart, minutesText, useFormat } from '../format';
import { Hours, type Shift, type Week } from './Hours';

interface Brief { id: string; name: string; startsAt: string }
export interface SService { id: number; name: string; about: string; minutes: number; buffer: number; price: number; deposit: number; active: boolean; staff: number[]; upcoming: number }
export interface SPerson { id: number; name: string; title: string; active: boolean; services: number[]; hours: Shift[]; upcoming: number; next: Brief | null; outside: Brief[] }
interface Data { services: SService[]; staff: SPerson[]; ideas: { services: { name: string; about: string }[]; people: string[]; titles: string[] } | null; id?: number | null }
type Save = (path: string, body: unknown, method: string, text: string) => Promise<Data>;
const TABS = [['services', 'Services'], ['team', 'Team'], ['hours', 'Opening hours']] as const;

export function Settings({ say, onVisit, onOut }: { say: (text: string, bad?: boolean) => void; onVisit: (day: string, id: string) => void; onOut: () => void }) {
  const f = useFormat();
  const [data, setData] = useState<Data | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('services');
  const [adding, setAdding] = useState(false);
  const [who, setWho] = useState(0);
  const [drafts, setDrafts] = useState<Record<number, Week>>({});
  const [asking, setAsking] = useState(false);
  const failed = (e: unknown) => ((e as ApiError).code === 'signed_out' ? onOut() : say((e as Error).message, true));
  const load = () => { api<Data>('/admin/settings').then(setData, failed); };
  useEffect(load, []);
  useLive(load);
  const unsaved = Object.keys(drafts).length > 0;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [unsaved]);

  const save: Save = async (path, body, method, text) => {
    try {
      const next = await api<Data>(`/admin${path}`, body, method);
      setData(next);
      say(text);
      return next;
    } catch (e) {
      if ((e as ApiError).code === 'signed_out') onOut();
      throw e;
    }
  };
  if (!data) return <p role="status">Opening settings…</p>;
  const services = data.services.filter((s) => s.active);
  const staff = data.staff.filter((s) => s.active);
  const person = staff.find((s) => s.id === who) ?? staff[0]!;
  const visit = (b: Brief) => onVisit(f.dayOf(b.startsAt), b.id);
  const goHours = (id: number) => { setWho(id); setTab('hours'); };
  const seen = [1, 2, 3, 4, 5, 6, 7].map((d) => {
    const all = staff.flatMap((s) => s.hours.filter((h) => h.weekday === d));
    return { d, text: all.length ? `${f.clockHour(Math.min(...all.map((h) => h.opens)))} to ${f.clockHour(Math.max(...all.map((h) => h.closes)))}` : 'Closed' };
  });
  const forService = (s?: SService) => ({ staff, ideas: data.ideas && { ...data.ideas, services: data.ideas.services.filter((i) => i.name === s?.name || !services.some((x) => x.name === i.name)) }, save });
  const forPerson = (s?: SPerson) => ({ services, ideas: data.ideas && { ...data.ideas, people: data.ideas.people.filter((n) => n === s?.name || !staff.some((x) => x.name === n)) }, save });

  return (
    <>
      <div className="desk-top">
        <h1>Settings</h1>
        <div className="switch" role="group" aria-label="Settings pages">
          {TABS.map(([id, label]) => <button key={id} aria-pressed={tab === id} onClick={() => { setTab(id); setAdding(false); }}>{label}{id === 'hours' && unsaved && <span className="sr">, not saved</span>}</button>)}
        </div>
      </div>
      {data.ideas && (
        <div className="notice demo-note">
          <p>Everyone trying the demo shares this studio, so new names come from a list. The sample settings return an hour after the last change.</p>
          {asking
            ? <span className="actions"><button className="btn" onClick={() => save('/settings/reset', {}, 'POST', 'Sample settings are back').then(() => { setDrafts({}); setAsking(false); }, failed)}>Yes, restore them</button><button className="link" onClick={() => setAsking(false)}>Keep changes</button></span>
            : <button className="link" onClick={() => setAsking(true)}>Restore the sample now</button>}
        </div>
      )}

      {tab === 'services' && (
        <section aria-label="Services">
          <div className="set-head"><p className="soft">Changes apply to new bookings. Existing ones keep their price and length.</p>{!adding && <button className="btn" onClick={() => setAdding(true)}><Icon name="plus" />Add a service</button>}</div>
          {adding && <div className="row new"><h2>New service</h2><ServiceForm {...forService()} onDone={() => setAdding(false)} /></div>}
          <ul className="rows">
            {services.map((s) => (
              <Row key={s.id} label={s.name} form={(done) => <ServiceForm s={s} {...forService(s)} onDone={done} />}
                warn={!s.staff.some((id) => staff.some((p) => p.id === id)) && 'Nobody offers this, so customers don’t see it.'}
                side={<><span className="faces">{staff.filter((p) => s.staff.includes(p.id)).map((p) => <Face key={p.id} id={p.id} name={p.name} size={34} />)}</span><b className="row-price">{f.money(s.price)}</b></>}>
                <b>{s.name}</b><span className="soft">{minutesText(s.minutes)}{s.buffer > 0 && `, then ${minutesText(s.buffer)} to clean up`}. {s.deposit ? `${f.money(s.deposit)} deposit` : 'No deposit'}</span>
              </Row>
            ))}
          </ul>
          <Removed items={data.services} kind="services" save={save} failed={failed} />
        </section>
      )}

      {tab === 'team' && (
        <section aria-label="Team">
          <div className="set-head"><p className="soft">Customers can choose any of these people, or take whoever is free.</p>{!adding && <button className="btn" onClick={() => setAdding(true)}><Icon name="plus" />Add a person</button>}</div>
          {adding && <div className="row new"><h2>New person</h2><PersonForm {...forPerson()} visit={visit} onDone={(id) => { setAdding(false); if (id) goHours(id); }} /></div>}
          <ul className="rows">
            {staff.map((p) => {
              const week = p.hours.reduce((sum, h) => sum + h.closes - h.opens, 0);
              const does = services.filter((s) => p.services.includes(s.id));
              return (
                <Row key={p.id} label={p.name} form={(done) => <PersonForm p={p} {...forPerson(p)} visit={visit} onDone={() => done()} onHours={() => goHours(p.id)} />} lead={<Face id={p.id} name={p.name} />}
                  warn={!week ? 'No working hours yet, so customers can’t book them.' : !does.length && 'No services chosen, so customers can’t book them.'}
                  side={<span className="soft">{perWeek(p.hours)}</span>}>
                  <b>{p.name}</b><span className="soft">{[p.title, does.map((s) => s.name).join(', ')].filter(Boolean).join('. ')}</span>
                </Row>
              );
            })}
          </ul>
          <Removed items={data.staff} kind="staff" save={save} failed={failed} />
        </section>
      )}

      {tab === 'hours' && (
        <section className="hours-page" aria-label="Opening hours">
          <div>
            <div className="people" role="radiogroup" aria-label="Whose hours">
              {staff.map((p) => (
                <label key={p.id} className="person">
                  <input type="radio" name="whose" checked={p.id === person.id} onChange={() => setWho(p.id)} /><Face id={p.id} name={p.name} />
                  <span><b>{p.name}</b><span className="soft">{drafts[p.id] ? 'Not saved' : perWeek(p.hours)}</span></span>
                </label>
              ))}
            </div>
            <Hours key={person.id} name={person.name} saved={person.hours} draft={drafts[person.id]}
              onDraft={(w) => setDrafts((d) => { const { [person.id]: _, ...rest } = d; return w ? { ...rest, [person.id]: w } : rest; })}
              onSave={(hours) => save(`/staff/${person.id}/hours`, { hours }, 'PUT', `${person.name}’s hours saved`)} />
            {person.outside.length > 0 && !drafts[person.id] && (
              <div className="notice outside">
                <p><b>{person.outside.length === 1 ? 'One booking falls' : `${person.outside.length} bookings fall`} outside these hours.</b> {person.outside.length === 1 ? 'It’s' : 'They’re'} still on, so move or cancel {person.outside.length === 1 ? 'it' : 'any'} {person.name} can’t do.</p>
                <ul>{person.outside.slice(0, 8).map((b) => <li key={b.id}><button className="link" onClick={() => visit(b)}>{b.name}, {f.nearDay(b.startsAt)}, {f.time(b.startsAt)}</button></li>)}</ul>
              </div>
            )}
          </div>
          <aside className="seen" aria-label="Opening hours customers see">
            <h2>What customers see</h2>
            <dl>{seen.map(({ d, text }) => <div key={d}><dt>{dayPart(addDays('2024-01-01', d - 1), { weekday: 'long' })}</dt><dd>{text}</dd></div>)}</dl>
            <p className="soft">The studio is open whenever someone is working.</p>
          </aside>
        </section>
      )}
    </>
  );
}

/** One line in a list that opens into its form. Several can be open at once, so nothing typed gets lost. */
function Row({ label, lead, children, side, warn, form }: { label: string; lead?: ReactNode; children: ReactNode; side: ReactNode; warn?: string | false; form: (done: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const head = useRef<HTMLButtonElement>(null);
  return (
    <li className={`row ${open ? 'is-open' : ''}`}>
      <button ref={head} className="row-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        {lead}<span className="row-text">{children}{warn && <span className="warn">{warn}</span>}</span>{side}<Icon name="down" /><span className="sr">Edit {label}</span>
      </button>
      {open && form(() => { setOpen(false); head.current?.focus(); })}
    </li>
  );
}

function Removed({ items, kind, save, failed }: { items: { id: number; name: string; active: boolean }[]; kind: 'services' | 'staff'; save: Save; failed: (e: unknown) => void }) {
  const gone = items.filter((s) => !s.active);
  if (!gone.length) return null;
  return (
    <details className="removed">
      <summary>Removed ({gone.length})</summary>
      <ul>{gone.map((s) => <li key={s.id}>{s.name}<button className="link" onClick={() => save(`/${kind}/${s.id}/restore`, {}, 'POST', `${s.name} is back`).catch(failed)}>Bring back<span className="sr"> {s.name}</span></button></li>)}</ul>
    </details>
  );
}

const perWeek = (hours: Shift[]) => `${Math.round(hours.reduce((n, h) => n + h.closes - h.opens, 0) / 6) / 10} hr a week`;
const plain = (n: number) => (n % 100 ? (n / 100).toFixed(2) : String(n / 100));
const toMoney = (text: string) => { const t = text.replace(/[,\s]/g, ''); return /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : NaN; };
const withNow = (list: number[], now: number) => [...new Set([...list, now])].sort((a, b) => a - b);

interface Problem { text: string; field?: string; code?: string }
/** Shows a refusal beside the field it is about. */
function useProblem() {
  const [problem, setProblem] = useState<Problem | null>(null);
  const on = (field: string) => (problem?.field === field ? { 'aria-invalid': true, 'aria-describedby': `why-${field}` } : {});
  const why = (field: string) => problem?.field === field && <span className="error" id={`why-${field}`} role="alert">{problem.text}</span>;
  const caught = (e: unknown, fields: string[]) => {
    const { message, field, code } = e as ApiError;
    setProblem({ text: message, code, field: code === 'name_used' ? 'name' : field && fields.includes(field) ? field : undefined });
  };
  return { problem, setProblem, on, why, caught };
}

function ServiceForm({ s, staff, ideas, save, onDone }: { s?: SService; staff: SPerson[]; ideas: Data['ideas']; save: Save; onDone: () => void }) {
  const f = useFormat();
  const [d, setD] = useState(() => ({
    name: s?.name ?? ideas?.services[0]?.name ?? '', about: s?.about ?? '', price: s ? plain(s.price) : '', deposit: s ? plain(s.deposit) : '',
    minutes: s?.minutes ?? 45, buffer: s?.buffer ?? 0, staff: s?.staff ?? staff.map((p) => p.id),
  }));
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const { problem, setProblem, on, why, caught } = useProblem();
  const set = (more: Partial<typeof d>) => { setD({ ...d, ...more }); setProblem(null); };
  const price = toMoney(d.price), deposit = toMoney(d.deposit || '0');
  const id = s?.id ?? 'new';

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (Number.isNaN(price)) return setProblem({ field: 'price', text: 'Write the price as a number, like 900.' });
    if (Number.isNaN(deposit)) return setProblem({ field: 'deposit', text: 'Write the deposit as a number, or leave it empty for none.' });
    setBusy(true);
    try {
      await save(s ? `/services/${s.id}` : '/services', { ...d, price, deposit }, s ? 'PUT' : 'POST', `${d.name.trim()} saved`);
      onDone();
    } catch (e) {
      caught(e, ['name', 'about', 'price', 'deposit']);
      setBusy(false);
    }
  }
  return (
    <form className="set-form" onSubmit={submit} noValidate>
      <div className="grid">
        <label className="wide">Name{ideas
          ? <select value={d.name} onChange={(e) => set({ name: e.target.value })} {...on('name')}>{ideas.services.map((i) => <option key={i.name}>{i.name}</option>)}</select>
          : <input value={d.name} maxLength={60} autoFocus={!s} onChange={(e) => set({ name: e.target.value })} {...on('name')} />}{why('name')}</label>
        {!ideas && <label className="wide">Short description<input value={d.about} maxLength={120} onChange={(e) => set({ about: e.target.value })} {...on('about')} />{why('about')}</label>}
        <label>Price<span className="money"><i>{f.symbol}</i><input inputMode="decimal" value={d.price} onChange={(e) => set({ price: e.target.value })} {...on('price')} /></span>{why('price')}</label>
        <label>Deposit to book<span className="money"><i>{f.symbol}</i><input inputMode="decimal" value={d.deposit} placeholder="None" onChange={(e) => set({ deposit: e.target.value })} {...on('deposit')} /></span>{why('deposit')}</label>
        <label>How long it takes<select value={d.minutes} onChange={(e) => set({ minutes: Number(e.target.value) })}>{withNow([15, 30, 45, 60, 75, 90, 105, 120, 150, 180, 210, 240, 300, 360, 420, 480], d.minutes).map((m) => <option key={m} value={m}>{minutesText(m)}</option>)}</select></label>
        <label>Clean-up afterwards<select value={d.buffer} onChange={(e) => set({ buffer: Number(e.target.value) })}>{withNow([0, 5, 10, 15, 20, 30, 45, 60], d.buffer).map((m) => <option key={m} value={m}>{m ? minutesText(m) : 'None'}</option>)}</select></label>
      </div>
      <Picks title="Who offers it" id={`who-${id}`} all={staff} chosen={d.staff} onChange={(list) => set({ staff: list })} face />
      {price >= 0 && deposit >= 0 && deposit <= price && <p className="sum" role="status">Customers pay <b>{deposit ? `${f.money(deposit)} to book and ${f.money(price - deposit)} at the studio` : `${f.money(price)} at the studio`}</b>. Each visit takes up {minutesText(d.minutes + d.buffer)} of the diary.</p>}
      {problem && !problem.field && <p className="error" role="alert">{problem.text}</p>}
      {asking ? (
        <div className="confirm">
          <p>Stop offering {s!.name}?{s!.upcoming > 0 && ` ${s!.upcoming === 1 ? 'The booking' : `The ${s!.upcoming} bookings`} already in the diary will stay.`}</p>
          <div className="actions"><button type="button" className="btn danger" onClick={() => save(`/services/${s!.id}`, undefined, 'DELETE', `${s!.name} removed`).catch((e) => { caught(e, []); setAsking(false); })}>Remove it</button><button type="button" className="btn quiet" onClick={() => setAsking(false)}>Keep it</button></div>
        </div>
      ) : (
        <div className="actions"><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className="btn quiet" onClick={onDone}>Cancel</button>{s && <button type="button" className="link remove" onClick={() => setAsking(true)}>Remove service</button>}</div>
      )}
    </form>
  );
}

function PersonForm({ p, services, ideas, save, visit, onDone, onHours }: { p?: SPerson; services: SService[]; ideas: Data['ideas']; save: Save; visit: (b: Brief) => void; onDone: (id?: number | null) => void; onHours?: () => void }) {
  const [d, setD] = useState(() => ({ name: p?.name ?? ideas?.people[0] ?? '', title: p?.title ?? ideas?.titles[0] ?? '', services: p?.services ?? [] as number[] }));
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const { problem, setProblem, on, why, caught } = useProblem();
  const set = (more: Partial<typeof d>) => { setD({ ...d, ...more }); setProblem(null); };
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await save(p ? `/staff/${p.id}` : '/staff', d, p ? 'PUT' : 'POST', p ? `${d.name.trim()} saved` : `${d.name.trim()} added. Now set their hours.`);
      onDone(r.id);
    } catch (e) {
      caught(e, ['name', 'title']);
      setBusy(false);
    }
  }
  return (
    <form className="set-form" onSubmit={submit} noValidate>
      <div className="grid">
        <label className="wide">Name{ideas
          ? <select value={d.name} onChange={(e) => set({ name: e.target.value })} {...on('name')}>{ideas.people.map((n) => <option key={n}>{n}</option>)}</select>
          : <input value={d.name} maxLength={40} autoFocus={!p} autoComplete="off" onChange={(e) => set({ name: e.target.value })} {...on('name')} />}{why('name')}</label>
        <label className="wide">Role{ideas
          ? <select value={d.title} onChange={(e) => set({ title: e.target.value })}>{ideas.titles.map((n) => <option key={n}>{n}</option>)}</select>
          : <input value={d.title} maxLength={40} placeholder="For example, Senior stylist" onChange={(e) => set({ title: e.target.value })} {...on('title')} />}{why('title')}</label>
      </div>
      <Picks title="What they do" id={`does-${p?.id ?? 'new'}`} all={services} chosen={d.services} onChange={(list) => set({ services: list })} />
      {problem && !problem.field && <p className="error" role="alert">{problem.text}</p>}
      {asking && p ? (
        <div className="confirm">
          {p.upcoming ? (
            <>
              <p>{p.name} still has {p.upcoming} upcoming {p.upcoming === 1 ? 'booking' : 'bookings'}. Move or cancel {p.upcoming === 1 ? 'it' : 'them'} first, so no customer is left waiting.</p>
              <div className="actions"><button type="button" className="btn" onClick={() => visit(p.next!)}>See the next one</button><button type="button" className="btn quiet" onClick={() => setAsking(false)}>Not now</button></div>
            </>
          ) : (
            <>
              <p>Remove {p.name} from the team? Their past bookings stay in the diary.</p>
              <div className="actions"><button type="button" className="btn danger" onClick={() => save(`/staff/${p.id}`, undefined, 'DELETE', `${p.name} removed`).catch((e) => { caught(e, []); setAsking(false); })}>Remove {p.name}</button><button type="button" className="btn quiet" onClick={() => setAsking(false)}>Keep them</button></div>
            </>
          )}
        </div>
      ) : (
        <div className="actions"><button className="btn" disabled={busy}>{busy ? 'Saving…' : p ? 'Save' : 'Add and set hours'}</button><button type="button" className="btn quiet" onClick={() => onDone()}>Cancel</button>{onHours && <button type="button" className="link" onClick={onHours}>Change their hours</button>}{p && <button type="button" className="link remove" onClick={() => setAsking(true)}>Remove from team</button>}</div>
      )}
    </form>
  );
}

function Picks({ title, id, all, chosen, onChange, face }: { title: string; id: string; all: { id: number; name: string }[]; chosen: number[]; onChange: (list: number[]) => void; face?: boolean }) {
  return (
    <fieldset className="picks">
      <legend>{title}</legend>
      <div>
        {all.map((x) => (
          <label key={x.id} className="pick">
            <input type="checkbox" name={id} checked={chosen.includes(x.id)} onChange={(e) => onChange(e.target.checked ? [...chosen, x.id] : chosen.filter((c) => c !== x.id))} />
            {face ? <Face id={x.id} name={x.name} size={30} /> : <i className="box"><Icon name="check" size={16} /></i>}{x.name}{face && <Icon name="check" size={16} />}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
