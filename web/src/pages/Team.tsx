import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { del, get, patch, post, put, type Player, type Position, type TeamDetail } from '../api';
import { Empty, ErrorBox, Loading } from '../components/ui';
import { Icon } from '../components/Icon';
import Pitch, { type LineupUpdate } from '../components/Pitch';
import { PITCH_LINES, POSITION_LABEL, teamFormat, useLoad } from '../util';

// Redom kao na terenu i u brojanju: napad, vezni red, obrana, vratar.
const POSITIONS: Position[] = ['FWD', 'MID', 'DEF', 'GK'];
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

  /** Premještanje na terenu (linija, klupa, mjesto u liniji): odmah se vidi, a poslužitelj vrati sastav i formaciju. */
  async function move(updates: LineupUpdate[]) {
    setError('');
    const byId = new Map(updates.map((u) => [u.id, u]));
    team.setData({ ...t, players: t.players.map((p) => ({ ...p, ...byId.get(p.id) })) });
    try {
      const r = await put<{ players: Player[]; formation: TeamDetail['formation'] }>(
        `/teams/${t.id}/lineup${t.league ? `?leagueId=${t.league.id}` : ''}`, { players: updates });
      team.setData((cur) => (cur ? { ...cur, players: r.players, formation: r.formation } : cur));
    } catch (e) { setError((e as Error).message); team.reload(); }
  }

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
          {/* Redom kao na terenu: napad, vezni red, obrana, vratar. */}
          <div className="line-counts">
            {PITCH_LINES.map((pos) => (
              <div key={pos}><span className="muted small">{POSITION_LABEL[pos]}</span>
                <strong>{pos === 'GK' ? f.goalkeepers : f.lines.find((l) => l.position === pos)?.count ?? 0}</strong></div>
            ))}
            <div className="bench-count"><span className="muted small">Klupa</span><strong>{t.players.length - starters}</strong></div>
          </div>
          <p className="small muted">Zapis formacije ide od obrane prema napadu, kako se formacije uobičajeno pišu (4-3-3 = 4 obrane, 3 vezna, 3 napadača).</p>
        </div>
        <Pitch players={t.players} formation={f} editable={t.canManage} onChange={move} />
      </div>

      <div className="card">
        <h2>Sastav</h2>
        {t.canManage && <p className="small muted">Pozicija i prva postava mijenjaju se povlačenjem na terenu; ovdje se uređuju ime i broj na dresu.</p>}
        {!t.players.length ? <Empty>Sastav je prazan.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th className="num">Br.</th><th>Igrač</th><th>Pozicija</th>{t.canManage && <th></th>}</tr></thead>
            <tbody>
              {t.players.map((p) => (
                // Ključ uključuje podatke: nakon spremanja (ili odbijene izmjene) polja se vrate na stanje s poslužitelja.
                <PlayerRow key={`${p.id}:${p.name}:${p.shirtNumber ?? ''}`} teamId={t.id} player={p} canManage={t.canManage}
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
              Igrači na klupi se ne broje u formaciju. Poveznica uz ime otvara statistiku igrača (golovi i asistencije) kroz godine.
            </p>
            <QuickLineup team={t} onSaved={team.reload} onError={setError} />
          </>
        )}
      </div>
    </div>
  );
}

/** Redak sastava: samo podaci igrača (ime, broj). Pozicija se mijenja povlačenjem na terenu. */
function PlayerRow({ player, canManage, onChange, onRemove }: {
  teamId: string; player: Player; canManage: boolean;
  onChange: (body: Record<string, unknown>) => void; onRemove: () => void;
}) {
  const [name, setName] = useState(player.name);
  const [nr, setNr] = useState(player.shirtNumber?.toString() ?? '');
  const role = <span className="small">{POSITION_LABEL[player.position]} {player.starter ? '' : <span className="badge">klupa</span>}</span>;
  if (!canManage) {
    return (
      <tr>
        <td className="num">{player.shirtNumber ?? '—'}</td>
        <td><Link to={`/igraci/${player.id}`} title="Statistika kroz godine"><strong>{player.name}</strong></Link></td>
        <td>{role}</td>
      </tr>
    );
  }
  // Sprema se kad polje izgubi fokus (ili na Enter), i samo ako se nešto promijenilo.
  const saveName = () => { const v = name.trim(); if (v.length >= 2 && v !== player.name) onChange({ name: v }); else setName(player.name); };
  const saveNr = () => {
    const v = nr === '' ? null : Number(nr);
    if (v !== player.shirtNumber && (v === null || (Number.isInteger(v) && v >= 1 && v <= 99))) onChange({ shirtNumber: v });
    else setNr(player.shirtNumber?.toString() ?? '');
  };
  const enter = (e: KeyboardEvent<HTMLInputElement>) => e.key === 'Enter' && e.currentTarget.blur();
  return (
    <tr>
      <td className="num"><input type="number" min={1} max={99} value={nr} style={{ width: 70 }} aria-label={`Broj na dresu – ${player.name}`}
        onChange={(e) => setNr(e.target.value)} onBlur={saveNr} onKeyDown={enter} /></td>
      <td>
        <div className="row" style={{ gap: '.4rem', flexWrap: 'nowrap' }}>
          <input value={name} minLength={2} maxLength={80} aria-label={`Ime – ${player.name}`}
            onChange={(e) => setName(e.target.value)} onBlur={saveName} onKeyDown={enter} />
          <Link to={`/igraci/${player.id}`} title="Statistika kroz godine" aria-label={`Statistika – ${player.name}`}><Icon name="chart" size={16} /></Link>
        </div>
      </td>
      <td>{role}</td>
      <td><button className="danger sm" onClick={onRemove}>Ukloni</button></td>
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
