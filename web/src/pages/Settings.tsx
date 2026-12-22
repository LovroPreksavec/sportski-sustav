import { useState, type FormEvent } from 'react';
import { THEMES, useTheme } from '../theme';
import { patch, post, type User } from '../api';
import { Icon } from '../components/Icon';
import { ErrorBox, PasswordInput } from '../components/ui';
import { useAuth } from '../auth';
import { ROLE_LABEL } from '../util';

export default function Settings() {
  const { theme, setTheme } = useTheme();
  const { user, logout } = useAuth();
  return (
    <div className="stack">
      <h1>Postavke i izgled</h1>
      <div className="card">
        <h2>Tema</h2>
        <p className="muted">Odabir se pamti na ovom uređaju.</p>
        <div className="theme-grid">
          {THEMES.map((t) => (
            <button key={t.id} className="theme-opt" aria-pressed={theme === t.id} onClick={() => setTheme(t.id)}>
              <span className="swatch"><i style={{ background: t.swatch[0] }} /><i style={{ background: t.swatch[1] }} /></span>
              <strong>{t.name}</strong>
            </button>
          ))}
        </div>
      </div>
      <div className="card">
        <h2>Račun</h2>
        <p>{user?.name} · {user?.email}<br /><span className="badge">{user && ROLE_LABEL[user.role]}</span></p>
        <button onClick={logout}>Odjava</button>
      </div>
      <NotificationsCard />
      <DeleteAccountCard />
    </div>
  );
}

/** Email obavijesti: podsjetnik na utakmicu i promjena termina/dvorane. */
function NotificationsCard() {
  const { user, setCurrentUser } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const on = user?.notify_email !== false;

  async function toggle(next: boolean) {
    setBusy(true); setError('');
    try { setCurrentUser(await patch<User>('/auth/me/preferences', { notifyEmail: next })); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <div className="card">
      <h2><Icon name="bell" /> Obavijesti</h2>
      <p className="muted">Podsjetnik dan prije utakmice i obavijest o promjeni termina ili dvorane. Email stiže i kad nisi u aplikaciji.</p>
      <label className="check">
        <input type="checkbox" checked={on} disabled={busy} onChange={(e) => toggle(e.target.checked)} />
        <span>Šalji mi obavijesti na {user?.email}</span>
      </label>
      <ErrorBox msg={error} />
    </div>
  );
}

/** Brisanje računa: lozinka -> mail s poveznicom -> potvrda na stranici /brisanje-racuna. */
function DeleteAccountCard() {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { setSentTo((await post<{ email: string }>('/auth/delete-account', { password })).email); setPassword(''); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <div className="card danger-zone">
      <h2>Brisanje računa</h2>
      {sentTo ? (
        <div className="alert info"><Icon name="mail" /> <span>Poslali smo mail na <strong>{sentTo}</strong>. Otvori poveznicu iz maila (vrijedi 1 sat) i potvrdi brisanje.</span></div>
      ) : !open ? (
        <>
          <p className="muted">Trajno briše tvoj račun: ime i email se uklanjaju, a buduće rezervacije otkazuju. Brisanje potvrđuješ poveznicom iz maila.</p>
          <div><button className="danger" onClick={() => setOpen(true)}><Icon name="trash" /> Obriši račun…</button></div>
        </>
      ) : (
        <form className="stack" onSubmit={submit}>
          <p className="muted">Za nastavak upiši lozinku. Zatim ti šaljemo mail s poveznicom za konačno brisanje.</p>
          <label>Lozinka<PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" /></label>
          <ErrorBox msg={error} />
          <div className="row">
            <button className="danger-solid" disabled={busy || !password}>Pošalji mail za potvrdu</button>
            <button type="button" onClick={() => { setOpen(false); setError(''); setPassword(''); }}>Odustani</button>
          </div>
        </form>
      )}
    </div>
  );
}
