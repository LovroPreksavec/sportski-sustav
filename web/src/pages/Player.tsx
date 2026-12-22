import { Link, useParams } from 'react-router-dom';
import { get, type PlayerSeason, type PlayerStats } from '../api';
import { Empty, ErrorBox, Loading } from '../components/ui';
import { Icon } from '../components/Icon';
import { POSITION_LABEL, seasonLabel, useLoad } from '../util';

/**
 * Učinak jednog igrača kroz godine.
 *
 * Turniri se ponavljaju svake godine, a svako izdanje je zasebno natjecanje sa svojom sezonom.
 * Izdanja istog turnira (ciklusa) prikazana su zajedno, pa se odmah vidi kako je igrač igrao
 * prošle, a kako ove godine.
 */
export default function Player() {
  const { id } = useParams();
  const q = useLoad(() => get<PlayerStats>(`/players/${id}/stats`), [id]);
  if (q.loading) return <Loading />;
  if (!q.data) return <ErrorBox msg={q.error || 'Igrač ne postoji.'} />;
  const { player, seasons, totals } = q.data;

  // Izdanja istog turnira idu zajedno; lige izvan ciklusa su posebna skupina.
  const groups = new Map<string, { name: string; rows: PlayerSeason[] }>();
  for (const s of seasons) {
    const key = s.seriesId ?? 'bez-ciklusa';
    if (!groups.has(key)) groups.set(key, { name: s.seriesName ?? 'Pojedinačna natjecanja', rows: [] });
    groups.get(key)!.rows.push(s);
  }

  return (
    <div className="stack">
      <div>
        <h1>{player.shirtNumber ? `${player.shirtNumber}. ` : ''}{player.name}</h1>
        <div className="muted">
          {POSITION_LABEL[player.position]} · <Link to={`/ekipe/${player.teamId}`}>{player.teamName}</Link>
          {player.starter ? ' · prva postava' : ' · klupa'}
        </div>
      </div>
      <ErrorBox msg={q.error} />

      <div className="card">
        <div className="fee-sum">
          <div><div className="small muted"><Icon name="ball" size={14} /> Golovi</div><div className="v">{totals.goals}</div></div>
          <div><div className="small muted"><Icon name="assist" size={14} /> Asistencije</div><div className="v">{totals.assists}</div></div>
          <div><div className="small muted">Autogolovi</div><div className="v">{totals.ownGoals}</div></div>
          <div><div className="small muted">Utakmica s učinkom</div><div className="v">{totals.matches}</div></div>
          <div><div className="small muted">Izdanja</div><div className="v">{totals.editions}</div></div>
        </div>
      </div>

      {!seasons.length ? (
        <Empty>Za ovog igrača još nije zabilježen nijedan gol ni asistencija.</Empty>
      ) : [...groups.entries()].map(([key, g]) => (
        <div className="card" key={key}>
          <h2><Icon name="trophy" /> {g.name}</h2>
          <div className="table-wrap"><table>
            <thead><tr>
              <th>Sezona</th><th>Natjecanje</th>
              <th className="num" title="Utakmica s učinkom">U</th>
              <th className="num" title="Golovi"><Icon name="ball" size={14} /></th>
              <th className="num" title="Asistencije"><Icon name="assist" size={14} /></th>
              <th className="num" title="Autogolovi">ag</th>
            </tr></thead>
            <tbody>
              {g.rows.map((s) => (
                <tr key={s.leagueId}>
                  <td><strong>{seasonLabel(s)}</strong></td>
                  <td><Link to={`/lige/${s.leagueId}`}>{s.leagueName}</Link></td>
                  <td className="num">{s.matches}</td>
                  <td className="num"><strong>{s.goals}</strong></td>
                  <td className="num">{s.assists}</td>
                  <td className="num">{s.ownGoals || ''}</td>
                </tr>
              ))}
              {g.rows.length > 1 && (
                <tr>
                  <td colSpan={2}><strong>Ukupno</strong></td>
                  <td className="num"><strong>{g.rows.reduce((a, x) => a + x.matches, 0)}</strong></td>
                  <td className="num"><strong>{g.rows.reduce((a, x) => a + x.goals, 0)}</strong></td>
                  <td className="num"><strong>{g.rows.reduce((a, x) => a + x.assists, 0)}</strong></td>
                  <td className="num"><strong>{g.rows.reduce((a, x) => a + x.ownGoals, 0) || ''}</strong></td>
                </tr>
              )}
            </tbody>
          </table></div>
        </div>
      ))}

      <p className="small muted">
        Svako izdanje turnira je zasebno natjecanje sa svojom sezonom, pa se prošlogodišnji turnir
        razlikuje od ovogodišnjeg. „U" je broj utakmica u kojima je igrač zabio ili asistirao.
      </p>
    </div>
  );
}
