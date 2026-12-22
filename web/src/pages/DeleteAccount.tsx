import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { post } from '../api';
import { useAuth } from '../auth';
import { Brand, Icon } from '../components/Icon';
import { ErrorBox } from '../components/ui';

/**
 * /brisanje-racuna?token=… – otvara se iz maila. Brisanje traži klik (ne briše se samim otvaranjem
 * poveznice, jer neki mail klijenti/skeneri same otvaraju poveznice).
 */
export default function DeleteAccount() {
  const [params] = useSearchParams();
  const { user, logout } = useAuth();
  const [state, setState] = useState<'ask' | 'busy' | 'done'>('ask');
  const [error, setError] = useState('');

  async function confirm() {
    setState('busy'); setError('');
    try {
      await post('/auth/delete-account/confirm', { token: params.get('token') ?? '' });
      if (user) logout();
      setState('done');
    } catch (e) { setError((e as Error).message); setState('ask'); }
  }

  return (
    <div className="auth">
      <div className="card verify-box">
        <Brand />
        {state === 'done' ? <>
          <Icon name="checkCircle" size={44} style={{ color: 'var(--ok)' }} />
          <h1>Račun je obrisan</h1>
          <p className="muted">Osobni podaci su uklonjeni, a buduće rezervacije otkazane. Poslali smo ti i mail s potvrdom.</p>
          <Link to="/" replace>Na početnu</Link>
        </> : <>
          <Icon name="trash" size={44} style={{ color: 'var(--danger)' }} />
          <h1>Trajno obrisati račun?</h1>
          <p className="muted">Ovo se ne može poništiti. Tvoje buduće rezervacije bit će otkazane, a ime i email uklonjeni.</p>
          <ErrorBox msg={error} />
          <button className="danger-solid" disabled={state === 'busy'} onClick={confirm}>Da, trajno obriši račun</button>
          <Link to="/" replace>Odustani</Link>
        </>}
      </div>
    </div>
  );
}
