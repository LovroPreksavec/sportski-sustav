import type { Role } from './api';
import type { IconName } from './components/Icon';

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

/** Stranice iz izbornika koje uloga smije otvoriti. */
export const navFor = (role: Role | undefined) =>
  NAV.filter((n) => !n.roles || (role && (role === 'organizer' || n.roles.includes(role))));
