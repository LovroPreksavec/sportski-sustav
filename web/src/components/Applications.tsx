import { useState } from 'react';
import { Link } from 'react-router-dom';
import { download, get, post, del, type League, type TeamApplication } from '../api';
import { Empty, ErrorBox, Loading } from './ui';
import { Icon } from './Icon';
import { useAuth } from '../auth';
import { APPLICATION_STATUS, fmtBytes, fmtDateTime, fmtMoney, useLoad } from '../util';

/** Prijave ekipa na natjecanje: organizator ih pregledava i prihvaća ili odbija. */
export default function Applications({ league, onChange }: { league: League; onChange: () => void }) {
  const list = useLoad(() => get<TeamApplication[]>(`/applications?leagueId=${league.id}`), [league.id]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  async function act(a: TeamApplication, approve: boolean) {
    const note = prompt(approve ? 'Poruka uz prihvaćanje (neobavezno):' : 'Zašto prijava nije prihvaćena?', '');
    if (note === null) return;
    setBusy(a.id); setError('');
    try {
      const body: Record<string, unknown> = { note: note || null };
      // Uz prihvaćanje se može odmah evidentirati uplaćena kotizacija.
      if (approve && a.fee_enabled && confirm(`Evidentirati kotizaciju ${fmtMoney(a.fee_amount, a.fee_currency)} kao uplaćenu?`)) {
        body.feePaid = a.fee_amount;
      }
      await post(`/applications/${a.id}/${approve ? 'approve' : 'reject'}`, body);
      list.reload(); onChange();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(''); }
  }

  if (list.loading) return <Loading />;
  const pending = list.data?.filter((a) => a.status === 'pending') ?? [];
  const decided = list.data?.filter((a) => a.status !== 'pending') ?? [];

  return (
    <div className="stack">
      <ErrorBox msg={error || list.error} />
      {!list.data?.length && <Empty>Još nema prijava. Ekipe se prijavljuju same – pošalji im poveznicu na ovo natjecanje.</Empty>}

      {pending.map((a) => (
        <div className="card stack" key={a.id}>
          <div className="row between">
            <div>
              <h3><Link to={`/ekipe/${a.team_id}`}>{a.team_name}</Link> <span className="badge warn">Čeka odluku</span></h3>
              <div className="small muted">
                Prijavio {a.applicant_name} ({a.applicant_email}){a.contact_phone ? ` · ${a.contact_phone}` : ''} · {fmtDateTime(a.created_at)}
              </div>
            </div>
            <div className="small muted">{a.player_count} igrača</div>
          </div>
          {a.note && <p>„{a.note}"</p>}
          <div className="row">
            {a.document_id ? (
              <button className="sm" onClick={() => download(`/applications/${a.id}/document`, a.document_name!)}>
                <Icon name="mail" size={14} /> Potvrda uplate ({a.document_name}, {fmtBytes(a.document_size ?? 0)})
              </button>
            ) : a.fee_enabled ? (
              <span className="badge danger">Bez potvrde uplate</span>
            ) : null}
            {a.fee_enabled && <span className="small muted">Kotizacija: {fmtMoney(a.fee_amount, a.fee_currency)}</span>}
          </div>
          <div className="row">
            <button className="primary" disabled={busy === a.id} onClick={() => act(a, true)}>Prihvati u natjecanje</button>
            <button className="danger" disabled={busy === a.id} onClick={() => act(a, false)}>Odbij</button>
          </div>
        </div>
      ))}

      {decided.length > 0 && (
        <div className="card">
          <h3>Riješene prijave</h3>
          <div className="table-wrap"><table>
            <thead><tr><th>Ekipa</th><th>Prijavio</th><th>Odluka</th><th className="hide-sm">Obrazloženje</th><th className="hide-sm">Datum</th></tr></thead>
            <tbody>
              {decided.map((a) => {
                const [cls, label] = APPLICATION_STATUS[a.status];
                return (
                  <tr key={a.id}>
                    <td><Link to={`/ekipe/${a.team_id}`}>{a.team_name}</Link></td>
                    <td className="muted">{a.applicant_name}</td>
                    <td><span className={`badge ${cls}`}>{label}</span></td>
                    <td className="muted hide-sm">{a.decision_note ?? '—'}</td>
                    <td className="muted hide-sm">{fmtDateTime(a.decided_at)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        </div>
      )}
    </div>
  );
}

/**
 * Prijave na početnoj: korisniku vlastite (uz povlačenje), organizatoru one koje čekaju odluku.
 * Vlasniku turnira ovdje stižu i prijave na njegov turnir – njih rješava u samom turniru.
 */
export function MyApplications() {
  const { user } = useAuth();
  const org = user?.role === 'organizer';
  const list = useLoad(() => get<TeamApplication[]>(`/applications${org ? '?status=pending' : ''}`), [org]);
  const [error, setError] = useState('');
  if (list.loading || !list.data?.length) return null;

  async function withdraw(a: TeamApplication) {
    if (!confirm(`Povući prijavu ekipe "${a.team_name}"?`)) return;
    try { await del(`/applications/${a.id}`); list.reload(); } catch (e) { setError((e as Error).message); }
  }

  return (
    <div className="card">
      <h2>{org ? 'Prijave ekipa koje čekaju odluku' : 'Prijave ekipa'}</h2>
      <ErrorBox msg={error} />
      <div className="table-wrap"><table>
        <thead><tr><th>Ekipa</th><th>Natjecanje</th><th>Stanje</th><th className="hide-sm">Prilog</th><th></th></tr></thead>
        <tbody>
          {list.data.map((a) => {
            const [cls, label] = APPLICATION_STATUS[a.status];
            return (
              <tr key={a.id}>
                <td><Link to={`/ekipe/${a.team_id}`}><strong>{a.team_name}</strong></Link></td>
                <td><Link to={`/lige/${a.league_id}`} className="muted">{a.league_name}</Link></td>
                <td><span className={`badge ${cls}`}>{label}</span>
                  {a.decision_note && <div className="small muted">{a.decision_note}</div>}</td>
                <td className="hide-sm">{a.document_name
                  ? <button className="sm" onClick={() => download(`/applications/${a.id}/document`, a.document_name!)}>{a.document_name}</button>
                  : <span className="small muted">—</span>}</td>
                <td>{a.applicant_id === user?.id
                  ? a.status === 'pending' && <button className="sm danger" onClick={() => withdraw(a)}>Povuci</button>
                  : <Link className="sm" to={`/lige/${a.league_id}`}>Pregledaj</Link>}</td>
              </tr>
            );
          })}
        </tbody>
      </table></div>
    </div>
  );
}
