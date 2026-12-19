import { useState, type FormEvent } from 'react';
import { useAuth } from '../auth';
import { ErrorBox, PasswordInput } from '../components/ui';
import { Brand } from '../components/Icon';

export default function Login() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const mismatch = mode === 'register' && password2.length > 0 && password !== password2;

  async function submit(e: FormEvent) {
    e.preventDefault(); setError('');
    if (mode === 'register' && password !== password2) { setError('Lozinke se ne podudaraju.'); return; }
    setBusy(true);
    try { await (mode === 'login' ? login(email, password) : register(email, name, password)); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <div className="auth">
      <form className="card" onSubmit={submit}>
        <Brand />
        <div>
          <h1>{mode === 'login' ? 'Prijava' : 'Novi račun'}</h1>
          <p className="muted small">Rezervacije terena, lige, rezultati i oprema na jednom mjestu.</p>
        </div>
        {mode === 'register' && <label>Ime i prezime<input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} autoComplete="name" /></label>}
        <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" /></label>
        <label>Lozinka<PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} required minLength={mode === 'register' ? 8 : 1}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>
        {mode === 'register' && (
          <label>Ponovi lozinku<PasswordInput value={password2} onChange={(e) => setPassword2(e.target.value)} required minLength={8}
            autoComplete="new-password" aria-invalid={mismatch} />
            {mismatch && <span className="small" style={{ color: 'var(--danger)' }}>Lozinke se ne podudaraju.</span>}
          </label>
        )}
        <ErrorBox msg={error} />
        <button className="primary" disabled={busy || mismatch} style={{ justifyContent: 'center' }}>{mode === 'login' ? 'Prijavi se' : 'Registriraj se'}</button>
        <button type="button" className="link" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); setPassword2(''); }}>
          {mode === 'login' ? 'Nemaš račun? Registriraj se' : 'Već imaš račun? Prijavi se'}
        </button>
        {mode === 'register' && <p className="small muted">Prvi registrirani korisnik postaje organizator; ostali su kapetani dok im organizator ne promijeni ulogu.</p>}
      </form>
    </div>
  );
}
