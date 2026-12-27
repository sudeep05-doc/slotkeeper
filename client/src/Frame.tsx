import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useFormat } from './format';

export function Flower() {
  return (
    <svg className="flower" viewBox="0 0 32 32" width="34" height="34" aria-hidden="true">
      {[[16, 7], [24.600, 13.200], [21.300, 23.300], [10.700, 23.300], [7.400, 13.200]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="5.600" fill="#ffb21a" />)}
      <circle cx="16" cy="16" r="4.800" fill="#e07a00" />
    </svg>
  );
}

export function Frame({ children, wide }: { children: ReactNode; wide?: boolean }) {
  const f = useFormat();
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      {f.demo && (
        <aside className="demo-bar" aria-label="About this demo">
          Demo product. No real salon, no real payments. <Link to="/race">Try to double-book it</Link> <Link to="/admin">See the owner’s view</Link>
        </aside>
      )}
      <header className="top">
        <Link to="/" className="brand"><Flower />{f.shop.name}</Link>
      </header>
      <main id="main" className={wide ? 'wide' : ''}>{children}</main>
    </>
  );
}
