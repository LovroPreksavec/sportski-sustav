import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth';
import { usePrefs } from './prefs';
import { appStarted } from './start';
import Layout from './components/Layout';
import { Loading } from './components/ui';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Bookings from './pages/Bookings';
import Leagues from './pages/Leagues';
import LeagueDetail from './pages/LeagueDetail';
import Teams from './pages/Teams';
import Team from './pages/Team';
import Player from './pages/Player';
import Venues from './pages/Venues';
import Equipment from './pages/Equipment';
import Users from './pages/Users';
import Settings from './pages/Settings';
import VerifyEmail from './pages/VerifyEmail';
import DeleteAccount from './pages/DeleteAccount';
import Games from './pages/Games';
import Game from './pages/Game';

/** Pri otvaranju vodi na stranicu iz Postavki; poslije toga "Početna" uvijek otvara pregled. */
function Start() {
  const { startPage } = usePrefs();
  return !appStarted.current && startPage !== '/' ? <Navigate to={startPage} replace /> : <Dashboard />;
}

export default function App() {
  const { user, loading } = useAuth();
  const { pathname } = useLocation();
  if (pathname === '/potvrda-emaila') return <VerifyEmail />;   // poveznice iz maila, rade i bez prijave
  if (pathname === '/brisanje-racuna') return <DeleteAccount />;
  if (loading) return <Loading />;
  if (!user) return <Login />;
  const org = user.role === 'organizer';
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Start />} />
        <Route path="termini" element={<Bookings />} />
        <Route path="lige" element={<Leagues />} />
        <Route path="lige/:id" element={<LeagueDetail />} />
        <Route path="igre" element={<Games />} />
        <Route path="igre/:id" element={<Game />} />
        <Route path="oprema" element={<Equipment />} />
        <Route path="postavke" element={<Settings />} />
        <Route path="ekipe" element={<Teams />} />
        <Route path="ekipe/:id" element={<Team />} />
        <Route path="igraci/:id" element={<Player />} />
        {org && <Route path="tereni" element={<Venues />} />}
        {org && <Route path="korisnici" element={<Users />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
