import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { get, post, type League, type Series } from '../api';
import { useAuth } from '../auth';
import { Empty, ErrorBox, Loading } from '../components/ui';
import { Icon } from '../components/Icon';
import { fmtMoney, teamFormat, useLoad } from '../util';

const NEW_SERIES = '__novi__';

export default function Leagues() {
  const { user } = useAuth();
  const nav = useNavigate();
  const leagues = useLoad(() => get<League[]>('/leagues'), []);
  const series = useLoad(() => get<Series[]>('/series'), []);
  const [f, setF] = useState({ name: '', sport: 'nogomet', pointsWin: 3, pointsDraw: 1, pointsLoss: 0, rounds: 1,
    outfieldPlayers: 10, hasGoalkeeper: true,
    seriesId: '', seriesName: '', season: new Date().getFullYear(), seasonLabel: '', trackAssists: true,
    feeEnabled: false, feeAmount: 0, feeCurrency: 'EUR', feeNote: '' });
  const [error, setError] = useState('');
  const creatingSeries = f.seriesId === NEW_SERIES;

  async function create(e: FormEvent) {
    e.preventDefault(); setError('');
    try {
      const l = await post<League>('/leagues', {
        ...f,
        seriesId: creatingSeries || !f.seriesId ? null : f.seriesId,
        seriesName: creatingSeries ? f.seriesName.trim() : null,
        seasonLabel: f.seasonLabel.trim() || null,
      });
      nav(`/lige/${l.id}`);
    } catch (err) { setError((err as Error).message); }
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
            <label>Igrača u polju
              <input type="number" min={1} max={10} value={f.outfieldPlayers}
                onChange={(e) => setF({ ...f, outfieldPlayers: +e.target.value })} />
            </label>
            <label className="check" style={{ alignSelf: 'center' }}>
              <input type="checkbox" checked={f.hasGoalkeeper} onChange={(e) => setF({ ...f, hasGoalkeeper: e.target.checked })} />
              <span>S vratarom (format {f.outfieldPlayers}+{f.hasGoalkeeper ? 1 : 0})</span>
            </label>
            <button className="primary">Stvori ligu</button>
          </div>
          <p className="small muted">
            Format ekipe kaže koliko igrača ide u prvu postavu, pa ekipe mogu složiti formaciju
            (npr. {f.outfieldPlayers === 5 ? '2-1-2 za format 5+1' : '4-3-3 za format 10+1'}).
          </p>
          <div className="form-grid">
            <label>Ciklus turnira
              <select value={f.seriesId} onChange={(e) => setF({ ...f, seriesId: e.target.value })}>
                <option value="">— samostalno natjecanje —</option>
                {series.data?.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.editions.length} izdanja)</option>)}
                <option value={NEW_SERIES}>+ novi ciklus…</option>
              </select>
            </label>
            {creatingSeries && (
              <label>Naziv ciklusa<input value={f.seriesName} minLength={2} maxLength={100} required placeholder="npr. Školska liga"
                onChange={(e) => setF({ ...f, seriesName: e.target.value })} /></label>
            )}
            <label>Sezona (godina)<input type="number" min={1900} max={2200} value={f.season}
              onChange={(e) => setF({ ...f, season: +e.target.value })} /></label>
            <label>Oznaka sezone<input value={f.seasonLabel} maxLength={20} placeholder="npr. 2026/27"
              onChange={(e) => setF({ ...f, seasonLabel: e.target.value })} /></label>
            <label className="check" style={{ alignSelf: 'center' }}>
              <input type="checkbox" checked={f.trackAssists} onChange={(e) => setF({ ...f, trackAssists: e.target.checked })} />
              <span>Bilježi asistencije</span>
            </label>
          </div>
          <p className="small muted">
            Turnir koji se ponavlja svake godine veži na isti ciklus i upiši sezonu – tako se prošlogodišnje izdanje
            razlikuje od novog, a statistika igrača se može pratiti kroz godine.
          </p>
          <label className="check">
            <input type="checkbox" checked={f.feeEnabled} onChange={(e) => setF({ ...f, feeEnabled: e.target.checked })} />
            <span>Naplaćuje se kotizacija</span>
          </label>
          {f.feeEnabled ? (
            <div className="form-grid">
              <label>Iznos po ekipi<input type="number" min={0} step="0.01" value={f.feeAmount}
                onChange={(e) => setF({ ...f, feeAmount: +e.target.value })} /></label>
              <label>Valuta<input value={f.feeCurrency} maxLength={8} onChange={(e) => setF({ ...f, feeCurrency: e.target.value.toUpperCase() })} /></label>
              <label>Čemu služi<input value={f.feeNote} maxLength={300} placeholder="nagrade, suci, proslava…"
                onChange={(e) => setF({ ...f, feeNote: e.target.value })} /></label>
            </div>
          ) : (
            <p className="small muted">Za školska i besplatna natjecanja ostavi isključeno – tada se kotizacija nigdje ne prikazuje.</p>
          )}
          <ErrorBox msg={error} />
        </form>
      )}
      {leagues.loading ? <Loading /> : !leagues.data?.length ? <Empty>Još nema liga.</Empty> : (
        <div className="grid">
          {leagues.data.map((l) => (
            <Link key={l.id} to={`/lige/${l.id}`} className="card" style={{ textDecoration: 'none', color: 'inherit' }}>
              <div className="row between"><h2>{l.name}</h2><span className={`badge ${l.status === 'active' ? 'ok' : ''}`}>{l.status === 'active' ? 'U tijeku' : l.status === 'draft' ? 'Priprema' : 'Završena'}</span></div>
              <div className="muted">{l.sport} · sezona {l.season_label ?? l.season} · format {teamFormat(l)} · {l.team_count} ekipa · {l.match_count} utakmica</div>
              {l.series_name && <div className="small muted"><Icon name="trophy" size={14} /> {l.series_name}</div>}
              <div className="small muted">Bodovanje {l.points_win}-{l.points_draw}-{l.points_loss}</div>
              {l.fee_enabled && <div className="small"><Icon name="coins" size={14} /> Kotizacija {fmtMoney(Number(l.fee_amount ?? 0), l.fee_currency)} po ekipi</div>}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
