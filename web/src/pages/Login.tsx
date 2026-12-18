import { useState, type FormEvent } from 'react';
import { useAuth } from '../auth';
import { ErrorBox } from '../components/ui';

export default function Login() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { await (mode === 'login' ? login(email, password) : register(email, name, password)); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <div className="auth">
      <form className="card" onSubmit={submit}>
        <div className="brand"><span className="logo">⚽</span><span>TerenLiga</span></div>
        <div>
          <h1>{mode === 'login' ? 'Prijava' : 'Novi račun'}</h1>
          <p className="muted small">Rezervacije terena, lige, rezultati i oprema na jednom mjestu.</p>
        </div>
        {mode === 'register' && <label>Ime i prezime<input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} autoComplete="name" /></label>}
        <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" /></label>
        <label>Lozinka<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={mode === 'register' ? 8 : 1}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>
        <ErrorBox msg={error} />
        <button className="primary" disabled={busy} style={{ justifyContent: 'center' }}>{mode === 'login' ? 'Prijavi se' : 'Registriraj se'}</button>
        <button type="button" className="link" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
          {mode === 'login' ? 'Nemaš račun? Registriraj se' : 'Već imaš račun? Prijavi se'}
        </button>
        {mode === 'register' && <p className="small muted">Prvi registrirani korisnik postaje organizator; ostali su kapetani dok im organizator ne promijeni ulogu.</p>}
      </form>
    </div>
  );
}
