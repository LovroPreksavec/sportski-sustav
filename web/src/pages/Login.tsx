import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../auth';
import { ApiError, get, post, type Captcha } from '../api';
import { ErrorBox, PasswordInput } from '../components/ui';
import { Brand, Icon } from '../components/Icon';

export default function Login() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [unverified, setUnverified] = useState(false);   // prijava odbijena: email nije potvrđen
  const [sentTo, setSentTo] = useState('');              // registracija uspjela: čeka se potvrda
  const [resent, setResent] = useState(false);
  const [captcha, setCaptcha] = useState<Captcha | null>(null);
  const [captchaAnswer, setCaptchaAnswer] = useState('');

  /** Nova slika; poslužitelj svaku captchu provjerava samo jednom, pa nakon neuspjeha treba nova. */
  const loadCaptcha = useCallback(async () => {
    setCaptchaAnswer('');
    try { setCaptcha(await get<Captcha>('/auth/captcha')); }
    catch (err) { setCaptcha(null); setError((err as Error).message); }
  }, []);
  // Captcha vrijedi ograničeno (10 min) – istekla se zamijeni sama, da registracija ne padne bez razloga.
  useEffect(() => {
    if (mode !== 'register' || !captcha) return;
    const t = setTimeout(() => void loadCaptcha(), Math.max(captcha.expiresInSec - 15, 30) * 1000);
    return () => clearTimeout(t);
  }, [mode, captcha, loadCaptcha]);

  const mismatch = mode === 'register' && password2.length > 0 && password !== password2;

  async function submit(e: FormEvent) {
    e.preventDefault(); setError(''); setUnverified(false);
    if (mode === 'register' && password !== password2) { setError('Lozinke se ne podudaraju.'); return; }
    setBusy(true);
    try {
      if (mode === 'login') await login(email, password);
      else {
        if (!captcha) { setError('Captcha se nije učitala. Klikni „Nova slika".'); return; }
        const r = await register(email, name, password, { captchaId: captcha.id, captchaAnswer });
        setSentTo(r.email); setResent(false);
      }
    } catch (err) {
      setError((err as Error).message);
      if (err instanceof ApiError && err.code === 'EMAIL_NOT_VERIFIED') setUnverified(true);
      if (mode === 'register') void loadCaptcha();
    } finally { setBusy(false); }
  }

  async function resend(to: string) {
    setBusy(true); setError('');
    try { await post('/auth/resend-verification', { email: to }); setResent(true); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  const switchMode = (m: 'login' | 'register') => {
    setMode(m); setError(''); setUnverified(false); setPassword2('');
    if (m === 'register') void loadCaptcha();
  };

  if (sentTo) {
    return (
      <div className="auth">
        <div className="card verify-box">
          <Brand />
          <Icon name="mail" size={44} />
          <h1>Provjeri svoj email</h1>
          <p className="muted">Poslali smo poveznicu za potvrdu na <strong>{sentTo}</strong>. Otvori je kako bi aktivirao račun (vrijedi 24 sata).</p>
          {resent && <div className="alert info"><Icon name="checkCircle" /> Nova poveznica je poslana.</div>}
          <ErrorBox msg={error} />
          <button type="button" disabled={busy} onClick={() => resend(sentTo)}>Pošalji ponovno</button>
          <button type="button" className="link" onClick={() => { setSentTo(''); switchMode('login'); setPassword(''); }}>Natrag na prijavu</button>
        </div>
      </div>
    );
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
        {mode === 'register' && (
          <div className="captcha">
            <div className="captcha-img">
              {captcha
                ? <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(captcha.svg)}`} width={200} height={70}
                    alt="Slika sa znakovima za prepisivanje" draggable={false} />
                : <span className="muted small">Učitavanje…</span>}
              <button type="button" onClick={() => void loadCaptcha()} title="Nova slika" aria-label="Nova slika"><Icon name="refresh" /></button>
            </div>
            <label>Prepiši znakove sa slike
              <input value={captchaAnswer} onChange={(e) => setCaptchaAnswer(e.target.value.toUpperCase())} required
                minLength={5} maxLength={8} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
            </label>
            <span className="small muted">Provjera da račun otvara osoba, a ne program. Velika i mala slova nisu bitna.</span>
          </div>
        )}
        <ErrorBox msg={error} />
        {unverified && (resent
          ? <div className="alert info"><Icon name="checkCircle" /> Nova poveznica je poslana na {email}.</div>
          : <button type="button" disabled={busy} onClick={() => resend(email)}><Icon name="mail" /> Pošalji poveznicu za potvrdu ponovno</button>)}
        <button className="primary" disabled={busy || mismatch} style={{ justifyContent: 'center' }}>{mode === 'login' ? 'Prijavi se' : 'Registriraj se'}</button>
        <button type="button" className="link" onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}>
          {mode === 'login' ? 'Nemaš račun? Registriraj se' : 'Već imaš račun? Prijavi se'}
        </button>
        {mode === 'register' && <p className="small muted">Nakon registracije stiže mail s poveznicom za potvrdu adrese. Prvi registrirani korisnik postaje organizator; ostali su obični korisnici dok im organizator ne dodijeli ulogu.</p>}
      </form>
    </div>
  );
}
