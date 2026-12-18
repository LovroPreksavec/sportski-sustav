import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { get, post, type League } from '../api';
import { useAuth } from '../auth';
import { Empty, ErrorBox, Loading } from '../components/ui';
import { useLoad } from '../util';

export default function Leagues() {
  const { user } = useAuth();
  const nav = useNavigate();
  const leagues = useLoad(() => get<League[]>('/leagues'), []);
  const [f, setF] = useState({ name: '', sport: 'nogomet', pointsWin: 3, pointsDraw: 1, pointsLoss: 0, rounds: 1 });
  const [error, setError] = useState('');

  async function create(e: FormEvent) {
    e.preventDefault(); setError('');
    try { const l = await post<League>('/leagues', f); nav(`/lige/${l.id}`); }
    catch (err) { setError((err as Error).message); }
  }

  return (
    <div className="stack">
      <h1>Lige i tablice</h1>
      <ErrorBox msg={leagues.error} />
      {user?.role === 'organizer' && (
        <form className="card" onSubmit={create}>
          <h2>Nova liga</h2>
          <div className="form-grid">
            <label>Naziv<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} /></label>
            <label>Sport<input value={f.sport} onChange={(e) => setF({ ...f, sport: e.target.value })} /></label>
            <label>Bodovi za pobjedu<input type="number" min={0} max={10} value={f.pointsWin} onChange={(e) => setF({ ...f, pointsWin: +e.target.value })} /></label>
            <label>Bodovi za neriješeno<input type="number" min={0} max={10} value={f.pointsDraw} onChange={(e) => setF({ ...f, pointsDraw: +e.target.value })} /></label>
            <label>Bodovi za poraz<input type="number" min={0} max={10} value={f.pointsLoss} onChange={(e) => setF({ ...f, pointsLoss: +e.target.value })} /></label>
            <label>Sustav
              <select value={f.rounds} onChange={(e) => setF({ ...f, rounds: +e.target.value })}>
                <option value={1}>Jednokružni</option><option value={2}>Dvokružni (doma i u gostima)</option>
              </select>
            </label>
            <button className="primary">Stvori ligu</button>
          </div>
          <ErrorBox msg={error} />
        </form>
      )}
      {leagues.loading ? <Loading /> : !leagues.data?.length ? <Empty>Još nema liga.</Empty> : (
        <div className="grid">
          {leagues.data.map((l) => (
            <Link key={l.id} to={`/lige/${l.id}`} className="card" style={{ textDecoration: 'none', color: 'inherit' }}>
              <div className="row between"><h2>{l.name}</h2><span className={`badge ${l.status === 'active' ? 'ok' : ''}`}>{l.status === 'active' ? 'U tijeku' : l.status === 'draft' ? 'Priprema' : 'Završena'}</span></div>
              <div className="muted">{l.sport} · {l.team_count} ekipa · {l.match_count} utakmica</div>
              <div className="small muted">Bodovanje {l.points_win}-{l.points_draw}-{l.points_loss}</div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
