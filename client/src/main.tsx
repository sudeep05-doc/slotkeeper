import '@fontsource-variable/figtree';
import '@fontsource-variable/gabarito';
import { lazy, StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom';
import { api, useLive, type Shop } from './api';
import { ShopContext } from './format';
import { Frame } from './Frame';
import { Book } from './pages/Book';
import { Booking } from './pages/Booking';
import { Pay } from './pages/Pay';
import { Race } from './pages/Race';
import './styles.css';

const Admin = lazy(() => import('./admin/Admin'));

function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => { scrollTo(0, 0); }, [pathname]);
  return null;
}

function App() {
  const [shop, setShop] = useState<Shop | null>(null);
  const [failed, setFailed] = useState('');
  const load = () => { setFailed(''); api<Shop>('/shop').then((s) => { document.title = s.shop.name; setShop(s); }, (e) => setFailed(e.message)); };
  useEffect(load, []);
  useLive(load, 'settings');
  if (!shop) return <main className="waiting">{failed ? <><p role="alert">{failed}</p><button className="btn" onClick={load}>Try again</button></> : <p role="status">Opening the diary…</p>}</main>;
  return (
    <ShopContext value={{ ...shop, reload: load }}>
      <BrowserRouter>
        <ScrollTop />
        <Suspense fallback={<main className="waiting"><p role="status">Opening…</p></main>}>
          <Routes>
            <Route path="/" element={<Book />} />
            <Route path="/pay/:ref" element={<Pay />} />
            <Route path="/booking/:id/:sig" element={<Booking />} />
            <Route path="/race" element={<Race />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="*" element={<Frame><h1>There’s nothing here.</h1><p><Link to="/">Book an appointment</Link></p></Frame>} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </ShopContext>
  );
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
