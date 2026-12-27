import { Face } from './Art';
import { minutesText, useFormat } from './format';

interface Props {
  service?: string;
  minutes?: number;
  staff?: { id: number; name: string } | null;
  start?: string | null;
  price?: number;
  deposit?: number;
  paid?: boolean;
  code?: string;
  name?: string;
  faded?: boolean;
}

/** The visit as a ticket. It fills in as people choose, and stays the same on every later page. */
export function Ticket({ service, minutes, staff, start, price, deposit = 0, paid, code, name, faded }: Props) {
  const f = useFormat();
  return (
    <div className={`ticket ${faded ? 'faded' : ''}`}>
      <div className="stub">
        {start ? <><span>{f.longDay(start)}</span><b>{f.time(start)}</b></> : <><span>Your visit</span><b className="blank">Pick a time</b></>}
      </div>
      <div className="slip">
        <div className="slip-main">
          <Face id={staff?.id ?? 0} name={staff?.name ?? 'Anyone'} size={56} />
          <p><b>{service ?? 'Choose a service'}</b><span>{[staff ? `with ${staff.name}` : service && 'with anyone free', minutes && minutesText(minutes)].filter(Boolean).join(', ')}</span></p>
        </div>
        {price !== undefined && (
          <dl>
            {name && <div><dt>Booked for</dt><dd>{name}</dd></div>}
            <div><dt>Total</dt><dd>{f.money(price)}</dd></div>
            {deposit > 0 && <div><dt>{paid ? 'Deposit paid' : 'Deposit now'}</dt><dd>{f.money(deposit)}</dd></div>}
            <div className="due"><dt>Pay at the studio</dt><dd>{f.money(price - deposit)}</dd></div>
          </dl>
        )}
        {code && <p className="code"><span>Reference</span>{code}</p>}
      </div>
    </div>
  );
}
