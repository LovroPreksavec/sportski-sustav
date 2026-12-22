import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { del, get, patch, post, type Team } from '../api';
import { useAuth } from '../auth';
import { Empty, ErrorBox, Loading } from '../components/ui';
import { useLoad } from '../util';

interface Person { id: string; name: string; email: string }

export default function Teams() {
  const { user } = useAuth();
  const org = user?.role === 'organizer';
  const teams = useLoad(() => get<Team[]>('/teams'), []);
  const captains = useLoad(() => (org ? get<Person[]>('/users/by-role/captain') : Promise.resolve([])), [org]);
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  async function add(e: FormEvent) {
    e.preventDefault(); setError('');
    try { await post('/teams', { name }); setName(''); teams.reload(); } catch (err) { setError((err as Error).message); }
  }
  async function setCaptain(t: Team, captainId: string) {
    try { await patch(`/teams/${t.id}`, { captainId: captainId || null }); teams.reload(); } catch (err) { setError((err as Error).message); }
  }
  async function remove(t: Team) {
    if (!confirm(`Obrisati ekipu "${t.name}"?`)) return;
    try { await del(`/teams/${t.id}`); teams.reload(); } catch (err) { setError((err as Error).message); }
  }
  return (
    <div className="stack">
      <h1>Ekipe i sastavi</h1>
      <p className="muted">Otvori ekipu za njezin sastav i formaciju. Sastav slaže kapetan ekipe.</p>
      {org && (
        <form className="card row" onSubmit={add}>
          <label className="grow">Naziv nove ekipe<input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} /></label>
          <button className="primary" style={{ alignSelf: 'end' }}>Dodaj ekipu</button>
        </form>
      )}
      <ErrorBox msg={error || teams.error} />
      {teams.loading ? <Loading /> : !teams.data?.length ? <Empty>Još nema ekipa. Ekipe nastaju i same – prijavom na natjecanje.</Empty> : (
        <div className="card table-wrap"><table>
          <thead><tr><th>Ekipa</th><th className="num">Igrača</th><th>Kapetan</th>{org && <th />}</tr></thead>
          <tbody>{teams.data.map((t) => (
            <tr key={t.id}>
              <td><Link to={`/ekipe/${t.id}`}><strong>{t.name}</strong></Link></td>
              <td className="num muted">{t.player_count ?? 0}</td>
              <td>{org ? (
                <select value={t.captain_id ?? ''} onChange={(e) => setCaptain(t, e.target.value)} aria-label={`Kapetan – ${t.name}`}>
                  <option value="">— nije dodijeljen —</option>
                  {captains.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  {/* kapetan koji je ekipu sam prijavio može imati drugu ulogu (npr. sudac) */}
                  {t.captain_id && !captains.data?.some((c) => c.id === t.captain_id) &&
                    <option value={t.captain_id}>{t.captain_name}</option>}
                </select>
              ) : <span className="muted">{t.captain_name ?? '—'}</span>}</td>
              {org && <td><button className="danger sm" onClick={() => remove(t)}>Obriši</button></td>}
            </tr>))}</tbody>
        </table>{org && <p className="small muted">Kapetan se bira među korisnicima s ulogom „Kapetan" (ulogu mijenjate u „Korisnici i uloge"); tko sam prijavi ekipu, dobiva je automatski.</p>}</div>
      )}
    </div>
  );
}
