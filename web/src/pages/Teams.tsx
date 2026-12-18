import { useState, type FormEvent } from 'react';
import { del, get, patch, post, type Team } from '../api';
import { Empty, ErrorBox, Loading } from '../components/ui';
import { useLoad } from '../util';

interface Person { id: string; name: string; email: string }

export default function Teams() {
  const teams = useLoad(() => get<Team[]>('/teams'), []);
  const captains = useLoad(() => get<Person[]>('/users/by-role/captain'), []);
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
      <h1>Ekipe</h1>
      <form className="card row" onSubmit={add}>
        <label className="grow">Naziv nove ekipe<input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} /></label>
        <button className="primary" style={{ alignSelf: 'end' }}>Dodaj ekipu</button>
      </form>
      <ErrorBox msg={error || teams.error} />
      {teams.loading ? <Loading /> : !teams.data?.length ? <Empty>Još nema ekipa.</Empty> : (
        <div className="card table-wrap"><table>
          <thead><tr><th>Ekipa</th><th>Kapetan</th><th /></tr></thead>
          <tbody>{teams.data.map((t) => (
            <tr key={t.id}>
              <td><strong>{t.name}</strong></td>
              <td><select value={t.captain_id ?? ''} onChange={(e) => setCaptain(t, e.target.value)}>
                <option value="">— nije dodijeljen —</option>
                {captains.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select></td>
              <td><button className="danger sm" onClick={() => remove(t)}>Obriši</button></td>
            </tr>))}</tbody>
        </table><p className="small muted">Kapetan se bira među korisnicima s ulogom „Kapetan" (ulogu mijenjate u „Korisnici i uloge").</p></div>
      )}
    </div>
  );
}
