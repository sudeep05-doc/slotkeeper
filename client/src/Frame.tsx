import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Bloom, Icon, Logo } from './Art';
import { addDays, dayPart, useFormat } from './format';

const STAGES = ['Choose', 'Pay', 'Done'];

export function Frame({ children, hero, stage }: { children: ReactNode; hero?: ReactNode; stage?: number }) {
  const f = useFormat();
  return (
    <div className="site">
      <a className="skip" href="#main">Skip to content</a>
      {f.demo && (
        <aside className="demo-bar" aria-label="About this demo">
          <span>Demo, no real payments</span> <Link to="/race">Try to double-book it</Link> <Link to="/admin">Owner’s view</Link>
        </aside>
      )}
      <header className={hero ? 'top on-sun' : 'top'}>
        <Link to="/" className="brand"><Logo />{f.shop.name}</Link>
        {stage !== undefined && (
          <ol className="stages" aria-label="Booking progress">
            {STAGES.map((s, i) => <li key={s} className={i < stage ? 'past' : ''} aria-current={i === stage ? 'step' : undefined}><i>{i < stage ? <Icon name="check" size={15} /> : i + 1}</i>{s}</li>)}
          </ol>
        )}
      </header>
      <main id="main">{hero}<div className="wrap">{children}</div></main>
      <Footer />
    </div>
  );
}

function Footer() {
  const f = useFormat();
  const today = new Date(`${f.today()}T00:00Z`).getUTCDay() || 7;
  const open = f.hours.find((h) => h.weekday === today);
  const now = f.minuteOfDay(new Date());
  const isOpen = open && now >= open.opens && now < open.closes;
  return (
    <footer>
      <div className="foot">
        <div>
          <p className="brand"><Logo />{f.shop.name}</p>
          <p className="open-now"><i className={isOpen ? 'on' : ''} />{isOpen ? `Open now, until ${f.clockHour(open.closes)}` : open && now < open.opens ? `Opens today at ${f.clockHour(open.opens)}` : 'Closed now. You can still book online.'}</p>
          {f.demo && <p>This studio is made up. It shows how the booking system works.</p>}
        </div>
        <div>
          <h2>Opening hours</h2>
          <dl>
            {[1, 2, 3, 4, 5, 6, 7].map((d) => {
              const h = f.hours.find((x) => x.weekday === d);
              return <div key={d} className={d === today ? 'today' : ''}><dt>{dayPart(addDays('2024-01-01', d - 1), { weekday: 'long' })}</dt><dd>{h ? `${f.clockHour(h.opens)} to ${f.clockHour(h.closes)}` : 'Closed'}</dd></div>;
            })}
          </dl>
        </div>
      </div>
      <svg className="foot-art" viewBox="0 0 420 200" aria-hidden="true"><Bloom x={300} y={150} r={112} turn={10} /><Bloom x={140} y={190} r={70} turn={40} /><Bloom x={410} y={60} r={48} /></svg>
    </footer>
  );
}
