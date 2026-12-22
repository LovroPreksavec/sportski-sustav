import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { del, get, patch, post, put, type Player, type Position, type TeamDetail } from '../api';
import { Empty, ErrorBox, Loading } from '../components/ui';
import { Icon } from '../components/Icon';
import Pitch from '../components/Pitch';
import { POSITION_LABEL, teamFormat, useLoad } from '../util';

const POSITIONS: Position[] = ['GK', 'DEF', 'MID', 'FWD'];
const emptyPlayer = { name: '', position: 'MID' as Position, shirtNumber: '', starter: true };

/** Prikaz ekipe: formacija prema formatu natjecanja + popis igrača (kapetan ga i uređuje). */
export default function Team() {
  const { id } = useParams();
  const [leagueId, setLeagueId] = useState('');
  const team = useLoad(() => get<TeamDetail>(`/teams/${id}${leagueId ? `?leagueId=${leagueId}` : ''}`), [id, leagueId]);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(emptyPlayer);

  if (team.loading) return <Loading />;
  if (!team.data) return <ErrorBox msg={team.error || 'Ekipa ne postoji.'} />;
  const t = team.data;
  const f = t.formation;

  const run = async (fn: () => Promise<unknown>) => {
    setError('');
    try { await fn(); team.reload(); } catch (e) { setError((e as Error).message); }
  };

  async function addPlayer(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      await post(`/teams/${t.id}/players`, {
        name: adding.name, position: adding.position, starter: adding.starter,
        shirtNumber: adding.shirtNumber === '' ? null : Number(adding.shirtNumber),
      });
      setAdding(emptyPlayer);
    });
  }

  const starters = t.players.filter((p) => p.starter).length;

  return (
    <div className="stack">
      <div className="row between">
        <div>
          <h1>{t.name}</h1>
          <div className="muted">Kapetan: {t.captain_name ?? 'nije određen'} · {t.players.length} igrača u sastavu</div>
        </div>
        {t.leagues.length > 1 && (
          <label>Natjecanje
            <select value={t.league?.id ?? ''} onChange={(e) => setLeagueId(e.target.value)}>
              {t.leagues.map((l) => <option key={l.id} value={l.id}>{l.name} ({teamFormat(l)})</option>)}
            </select>
          </label>
        )}
      </div>
      <ErrorBox msg={error || team.error} />

      <div className="grid" style={{ gridTemplateColumns: 'minmax(280px, 1fr) minmax(320px, 1.3fr)' }}>
        <div className="card stack">
          <div>
            <div className="small muted">Formacija {t.league ? `· ${t.league.name}` : ''}</div>
            <div className="formation-label">{f.label || '—'}</div>
            <div className="small muted">
              Format {f.format} · u prvoj postavi {starters} {f.goalkeepers ? '(s vratarom)' : ''}
            </div>
          </div>
          {!t.league && <div className="alert info"><Icon name="alert" /> Ekipa još nije ni u jednom natjecanju, pa se formacija računa po zadanom formatu 10+1.</div>}
          {f.valid
            ? <div className="alert info"><Icon name="checkCircle" /> Prva postava odgovara formatu {f.format}.</div>
            : f.problems.map((pr, i) => <div key={i} className="alert error"><Icon name="alert" /> {pr}</div>)}
          <div className="table-wrap"><table>
            <tbody>
              {f.lines.map((l) => (
                <tr key={l.position}><td>{POSITION_LABEL[l.position]}</td><td className="num"><strong>{l.count}</strong></td></tr>
              ))}
              <tr><td>Vratar</td><td className="num"><strong>{f.goalkeepers}</strong></td></tr>
            </tbody>
          </table></div>
        </div>
        <Pitch players={t.players} formation={f} />
      </div>

      <div className="card">
        <h2>Sastav</h2>
        {!t.players.length ? <Empty>Sastav je prazan.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th className="num">Br.</th><th>Igrač</th><th>Pozicija</th><th>Prva postava</th>{t.canManage && <th></th>}</tr></thead>
            <tbody>
              {t.players.map((p) => (
                <PlayerRow key={p.id} teamId={t.id} player={p} canManage={t.canManage}
                  onChange={(body) => run(() => patch(`/teams/${t.id}/players/${p.id}`, body))}
                  onRemove={() => { if (confirm(`Ukloniti igrača "${p.name}"?`)) void run(() => del(`/teams/${t.id}/players/${p.id}`)); }} />
              ))}
            </tbody>
          </table></div>
        )}
        {t.canManage && (
          <>
            <form className="form-grid" onSubmit={addPlayer} style={{ marginTop: '.75rem' }}>
              <label>Ime i prezime<input value={adding.name} required minLength={2} maxLength={80}
                onChange={(e) => setAdding({ ...adding, name: e.target.value })} /></label>
              <label>Pozicija
                <select value={adding.position} onChange={(e) => setAdding({ ...adding, position: e.target.value as Position })}>
                  {POSITIONS.map((p) => <option key={p} value={p}>{POSITION_LABEL[p]}</option>)}
                </select>
              </label>
              <label>Broj na dresu<input type="number" min={1} max={99} value={adding.shirtNumber}
                onChange={(e) => setAdding({ ...adding, shirtNumber: e.target.value })} /></label>
              <label className="check" style={{ alignSelf: 'center' }}>
                <input type="checkbox" checked={adding.starter} onChange={(e) => setAdding({ ...adding, starter: e.target.checked })} />
                <span>Prva postava</span>
              </label>
              <button className="primary">Dodaj igrača</button>
            </form>
            <p className="small muted">
              Pozicija igrača određuje formaciju: broj igrača u obrani, veznom redu i napadu daje zapis poput 4-3-3.
              Igrači izvan prve postave se ne broje. Ime igrača otvara njegovu statistiku (golovi i asistencije) kroz godine.
            </p>
            <QuickLineup team={t} onSaved={team.reload} onError={setError} />
          </>
        )}
      </div>
    </div>
  );
}

function PlayerRow({ player, canManage, onChange, onRemove }: {
  teamId: string; player: Player; canManage: boolean;
  onChange: (body: Record<string, unknown>) => void; onRemove: () => void;
}) {
  return (
    <tr>
      <td className="num">{player.shirtNumber ?? '—'}</td>
      <td><Link to={`/igraci/${player.id}`} title="Statistika kroz godine"><strong>{player.name}</strong></Link></td>
      <td>
        {canManage ? (
          <select value={player.position} onChange={(e) => onChange({ position: e.target.value })} aria-label={`Pozicija – ${player.name}`}>
            {POSITIONS.map((p) => <option key={p} value={p}>{POSITION_LABEL[p]}</option>)}
          </select>
        ) : POSITION_LABEL[player.position]}
      </td>
      <td>
        {canManage ? (
          <label className="check"><input type="checkbox" checked={player.starter}
            onChange={(e) => onChange({ starter: e.target.checked })} aria-label={`Prva postava – ${player.name}`} /><span className="small muted">u postavi</span></label>
        ) : player.starter ? <span className="badge ok">Prva postava</span> : <span className="badge">Klupa</span>}
      </td>
      {canManage && <td><button className="danger sm" onClick={onRemove}>Ukloni</button></td>}
    </tr>
  );
}

/** Brzo slaganje postave: upiši željenu formaciju (npr. 4-3-3) i rasporedi igrače po linijama. */
function QuickLineup({ team, onSaved, onError }: { team: TeamDetail; onSaved: () => void; onError: (m: string) => void }) {
  const [wanted, setWanted] = useState('');
  const [busy, setBusy] = useState(false);
  const outfield = team.league?.outfield_players ?? 10;

  async function apply(e: FormEvent) {
    e.preventDefault();
    const parts = wanted.split('-').map((n) => Number(n.trim()));
    if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n) || n < 0)) {
      return onError('Formaciju upiši kao tri broja, npr. 4-3-3 (obrana-vezni-napad).');
    }
    if (parts.reduce((a, b) => a + b, 0) !== outfield) {
      return onError(`Zbroj mora biti ${outfield} – toliko igrača format ${teamFormat(team.league ?? { outfield_players: 10, has_goalkeeper: true })} ima u polju.`);
    }
    // Igrači se raspoređuju redom kojim su u sastavu, a prvi vratar ostaje na golu.
    const gk = team.players.find((p) => p.position === 'GK');
    const rest = team.players.filter((p) => p.id !== gk?.id);
    const order: Position[] = [...Array(parts[0]).fill('DEF'), ...Array(parts[1]).fill('MID'), ...Array(parts[2]).fill('FWD')];
    if (rest.length < order.length) return onError(`Za ${wanted} treba ${order.length} igrača u polju, a u sastavu ih je ${rest.length}.`);

    const players = [
      ...(gk ? [{ id: gk.id, position: 'GK' as Position, starter: true }] : []),
      ...rest.map((p, i) => i < order.length
        ? { id: p.id, position: order[i], starter: true }
        : { id: p.id, position: p.position, starter: false }),
    ];
    setBusy(true); onError('');
    try { await put(`/teams/${team.id}/lineup`, { players }); setWanted(''); onSaved(); }
    catch (err) { onError((err as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <form className="row" onSubmit={apply} style={{ marginTop: '.5rem' }}>
      <label className="grow" style={{ maxWidth: 220 }}>Složi formaciju
        <input value={wanted} onChange={(e) => setWanted(e.target.value)} placeholder={outfield === 5 ? '2-1-2' : '4-3-3'} />
      </label>
      <button style={{ alignSelf: 'end' }} disabled={busy || !wanted}>Rasporedi igrače</button>
    </form>
  );
}
