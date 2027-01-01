import { Link } from 'react-router-dom';
import { get, type Booking, type DamageReport, type Match } from '../api';
import { useAuth } from '../auth';
import { usePrefs } from '../prefs';
import { Empty, ErrorBox, Loading, MatchStatus } from '../components/ui';
import { fmtDateTime, SEVERITY, useLoad } from '../util';
import { Icon } from '../components/Icon';
import { MyApplications } from '../components/Applications';

export default function Dashboard() {
  const { user } = useAuth();
  const prefs = usePrefs();
  const org = user?.role === 'organizer';
  const now = new Date(), week = new Date(Date.now() + 7 * 86400000);
  const bookings = useLoad(() => get<Booking[]>(`/bookings?mine=${!org}&from=${now.toISOString()}&to=${week.toISOString()}`), [org]);
  const matches = useLoad(() => get<Match[]>(`/matches?upcoming=true&mine=${!org}`), [org], 15000);
  const damage = useLoad(() => get<DamageReport[]>('/damage-reports'), []);

  const live = matches.data?.filter((m) => m.status === 'live') ?? [];
  const open = damage.data?.filter((d) => d.status === 'open') ?? [];

  return (
    <div className="stack">
      <div><h1>Bok, {user?.name.split(' ')[0]}</h1><p className="muted">Pregled onoga što dolazi.</p></div>
      <ErrorBox msg={bookings.error || matches.error} />

      {prefs.dashStats && <div className="grid">
        <div className="card"><div className="muted small">Rezervacije (7 dana)</div><div className="stat">{bookings.data?.length ?? '–'}</div><Link to="/termini">Otvori termine <Icon name="arrowRight" size={16} /></Link></div>
        <div className="card"><div className="muted small">Utakmice uživo</div><div className="stat">{live.length}</div><Link to="/lige">Lige i tablice <Icon name="arrowRight" size={16} /></Link></div>
        <div className="card"><div className="muted small">Otvorene prijave oštećenja</div><div className="stat">{open.length}</div><Link to="/oprema">Oprema <Icon name="arrowRight" size={16} /></Link></div>
      </div>}

      {prefs.dashApplications && <MyApplications />}

      {prefs.dashMatches && <div className="card">
        <h2>Nadolazeće utakmice</h2>
        {matches.loading ? <Loading /> : !matches.data?.length ? <Empty>Nema nadolazećih utakmica.</Empty> : (
          <div className="table-wrap"><table><tbody>
            {matches.data.slice(0, prefs.dashMatchCount).map((m) => (
              <tr key={m.id}>
                <td>{fmtDateTime(m.starts_at)}</td>
                <td><strong>{m.home_name}</strong> – <strong>{m.away_name}</strong></td>
                <td className="muted">{m.venue_name ?? 'teren nije određen'}</td>
                <td className="num">{m.status !== 'scheduled' ? `${m.home_score} : ${m.away_score}` : ''}</td>
                <td><MatchStatus m={m} /></td>
              </tr>
            ))}
          </tbody></table></div>
        )}
      </div>}

      {org && open.length > 0 && (
        <div className="card">
          <h2>Oštećena oprema – treba pažnju</h2>
          {open.slice(0, 5).map((d) => (
            <div key={d.id} className="row between" style={{ padding: '.4rem 0' }}>
              <span><strong>{d.equipment_name}</strong> – {d.description}</span>
              <span className={`badge ${d.severity === 'minor' ? 'warn' : 'danger'}`}>{SEVERITY[d.severity]}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
