import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth';
import { useTheme, THEMES } from '../theme';
import type { Role } from '../api';
import { Brand, Icon, type IconName } from './Icon';
import Bell from './Bell';

const NAV: { to: string; label: string; ico: IconName; roles?: Role[] }[] = [
  { to: '/', label: 'Početna', ico: 'home' },
  { to: '/termini', label: 'Termini i rezervacije', ico: 'calendar' },
  { to: '/lige', label: 'Lige i tablice', ico: 'trophy' },
  { to: '/igre', label: 'Igraj – pozivi na utakmicu', ico: 'ball' },
  { to: '/ekipe', label: 'Ekipe i sastavi', ico: 'users' },
  { to: '/tereni', label: 'Tereni i QR kodovi', ico: 'pin', roles: ['organizer'] },
  { to: '/oprema', label: 'Oprema i oštećenja', ico: 'toolbox' },
  { to: '/korisnici', label: 'Korisnici i uloge', ico: 'key', roles: ['organizer'] },
  { to: '/postavke', label: 'Postavke i izgled', ico: 'palette' },
];

export default function Layout() {
  const { user, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const btn = useRef<HTMLButtonElement>(null);

  useEffect(() => setOpen(false), [loc.pathname]);             // zatvori izbornik nakon navigacije
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const links = NAV.filter((n) => !n.roles || (user && (user.role === 'organizer' || n.roles.includes(user.role))));
  const current = links.find((l) => l.to === '/' ? loc.pathname === '/' : loc.pathname.startsWith(l.to));

  return (
    <>
      <div className="topbar no-print">
        <button ref={btn} className="hamburger" aria-label={open ? 'Zatvori izbornik' : 'Otvori izbornik'}
          aria-expanded={open} aria-controls="drawer" onClick={() => setOpen((o) => !o)}><span /></button>
        <Brand />
        <span className="muted grow hide-sm">{current?.label}</span>
        <span className="small muted hide-sm">{user?.name}</span>
        <Bell />
      </div>

      <div className={`overlay ${open ? 'open' : ''}`} onClick={() => setOpen(false)} />
      <aside id="drawer" className={`drawer ${open ? 'open' : ''}`} aria-label="Glavni izbornik" aria-hidden={!open}>
        <header>
          <div><strong>{user?.name}</strong><div className="small muted">{user?.email}</div></div>
          <button className="sm" onClick={() => setOpen(false)} aria-label="Zatvori"><Icon name="close" /></button>
        </header>
        <nav>
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.to === '/'} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} tabIndex={open ? 0 : -1}>
              <span className="ico"><Icon name={l.ico} size={20} /></span>{l.label}
            </NavLink>
          ))}
        </nav>
        <footer>
          <label>Tema
            <select value={theme} onChange={(e) => setTheme(e.target.value as typeof theme)} tabIndex={open ? 0 : -1}>
              {THEMES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <button onClick={logout} tabIndex={open ? 0 : -1}><Icon name="logout" /> Odjava</button>
        </footer>
      </aside>

      <main className="page"><Outlet /></main>
    </>
  );
}
