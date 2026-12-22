import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { post, type User } from '../api';
import { useAuth } from '../auth';
import { Brand, Icon } from '../components/Icon';

/** /potvrda-emaila?token=… – otvara se iz maila; potvrđuje adresu i prijavljuje korisnika. */
export default function VerifyEmail() {
  const [params] = useSearchParams();
  const { acceptSession } = useAuth();
  const navigate = useNavigate();
  const [state, setState] = useState<'busy' | 'ok' | 'error'>('busy');
  const [error, setError] = useState('');
  const done = useRef(false);   // StrictMode u razvoju poziva efekt dvaput, a token je jednokratan

  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const token = params.get('token') ?? '';
    post<{ token: string; user: User }>('/auth/verify-email', { token })
      .then((r) => {
        setState('ok');
        setTimeout(() => { acceptSession(r); navigate('/', { replace: true }); }, 1500);
      })
      .catch((e) => { setError((e as Error).message); setState('error'); });
  }, [params, acceptSession, navigate]);

  return (
    <div className="auth">
      <div className="card verify-box">
        <Brand />
        {state === 'busy' && <p className="muted">Potvrđujem email…</p>}
        {state === 'ok' && <>
          <Icon name="checkCircle" size={44} style={{ color: 'var(--ok)' }} />
          <h1>Email je potvrđen</h1>
          <p className="muted">Prijavljujem te u aplikaciju…</p>
          <p className="small muted">Na mobitelu se sada možeš prijaviti istim emailom i lozinkom.</p>
        </>}
        {state === 'error' && <>
          <Icon name="alert" size={44} style={{ color: 'var(--danger)' }} />
          <h1>Potvrda nije uspjela</h1>
          <p className="muted">{error}</p>
          <Link to="/" replace>Natrag na prijavu</Link>
        </>}
      </div>
    </div>
  );
}
