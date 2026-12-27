import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, get, post, type MatchEvents as MatchEventsData, type Player } from '../api';
import { Empty, ErrorBox, Loading, Modal, StatusBadge } from './ui';
import { Icon } from './Icon';
import { fmtTime, fromLocalInput, sideName, useLoad } from '../util';

type Tab = 'tijek' | 'statistika';

/** Igrač u izborniku: broj na dresu pomaže kad se dva igrača zovu slično. */
const option = (p: Player) => `${p.shirtNumber ? `${p.shirtNumber}. ` : ''}${p.name}`;

/**
 * Tijek utakmice i učinak igrača.
 *
 * Organizator unosi golove (strijelac i, ako liga bilježi asistencije, asistent), a rezultat
 * se iz tih zapisa preračuna sam. Svi ostali vide tijek i tablicu učinka.
 */
export default function MatchEvents({ matchId, onClose, onChanged }: {
  matchId: string; onClose: () => void; onChanged?: () => void;
}) {
  const q = useLoad(() => get<MatchEventsData>(`/matches/${matchId}/events`), [matchId]);
  const [tab, setTab] = useState<Tab>('tijek');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const d = q.data;

  async function run(fn: () => Promise<MatchEventsData>) {
    setBusy(true); setError('');
    try { q.setData(await fn()); onChanged?.(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  const title = d ? `${sideName(d.match, 'home')} – ${sideName(d.match, 'away')}` : 'Tijek utakmice';
  if (!d) return <Modal title={title} onClose={onClose}>{q.loading ? <Loading /> : <ErrorBox msg={q.error} />}</Modal>;

  const teamName = (id: string) => (id === d.teams.home.id ? d.teams.home.name : d.teams.away.name) ?? 'nepoznata ekipa';
  // Dok se u eliminaciji ne zna tko igra, nema se što ni bilježiti.
  const known = !!d.teams.home.id && !!d.teams.away.id;
  const ev = d.score.fromEvents;

  return (
    <Modal title={title} onClose={onClose}>
      <div className="stack">
        <div className="row between">
          <div>
            <div className="small muted">{d.match.league_name} · {d.match.round}. kolo</div>
            <div className="formation-label">{ev.home} : {ev.away}</div>
            <div className="small muted">prema zabilježenim golovima</div>
          </div>
          <StatusBadge status={d.match.status} />
        </div>

        <MatchClock data={d} busy={busy} onAction={(fn) => run(async () => { await fn(); return get<MatchEventsData>(`/matches/${matchId}/events`); })} />

        {!d.score.matches && (
          <div className="alert error">
            <Icon name="alert" />
            <span>
              Upisani rezultat {d.score.recorded ? `${d.score.recorded.home}:${d.score.recorded.away}` : '—'} ne poklapa se
              sa zabilježenim golovima ({ev.home}:{ev.away}).
              {d.canEdit && <> <button className="sm" disabled={busy}
                onClick={() => run(() => post<MatchEventsData>(`/matches/${matchId}/events/apply-score`))}>Uskladi rezultat</button></>}
            </span>
          </div>
        )}

        <div className="tabs" role="tablist">
          {([['tijek', 'Tijek'], ['statistika', 'Statistika']] as [Tab, string][]).map(([t, label]) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{label}</button>
          ))}
        </div>

        <ErrorBox msg={error} />

        {tab === 'tijek' ? (
          <>
            {!d.events.length ? <Empty>Još nije zabilježen nijedan gol.</Empty> : (
              <ul className="timeline">
                {d.events.map((e) => (
                  <li key={e.id}>
                    <span className="min">{e.minute !== null ? `${e.minute}'` : '—'}</span>
                    <Icon name="ball" size={16} />
                    <span className="grow">
                      <strong>{e.playerName ?? 'nepoznat strijelac'}</strong>
                      {e.type === 'own_goal' && <> <span className="badge danger">autogol</span></>}
                      {e.assistName && <div className="small muted"><Icon name="assist" size={13} /> asistencija: {e.assistName}</div>}
                    </span>
                    <span className="small muted">{teamName(e.teamId)}</span>
                    {d.canEdit && (
                      <button className="danger sm" disabled={busy} aria-label="Obriši zapis"
                        onClick={() => run(() => api<MatchEventsData>('DELETE', `/matches/${matchId}/events/${e.id}`))}>
                        <Icon name="trash" size={14} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {d.canEdit && (known
              ? <GoalForm data={d} busy={busy} onAdd={(body) => run(() => post<MatchEventsData>(`/matches/${matchId}/events`, body))} />
              : <div className="alert info"><Icon name="bracket" /> Ekipe se znaju tek kad prethodno kolo završi.</div>)}
          </>
        ) : (
          !d.stats.length ? <Empty>Nema učinka za prikaz – prvo zabilježite golove.</Empty> : (
            <div className="table-wrap"><table>
              <thead><tr>
                <th>Igrač</th><th className="hide-sm">Ekipa</th>
                <th className="num" title="Golovi"><Icon name="ball" size={14} /></th>
                {d.trackAssists && <th className="num" title="Asistencije"><Icon name="assist" size={14} /></th>}
                <th className="num" title="Autogolovi">ag</th>
              </tr></thead>
              <tbody>
                {d.stats.map((s) => (
                  <tr key={s.playerId}>
                    <td>
                      <Link to={`/igraci/${s.playerId}`}>{s.shirtNumber ? `${s.shirtNumber}. ` : ''}{s.playerName}</Link>
                    </td>
                    <td className="muted hide-sm">{teamName(s.teamId)}</td>
                    <td className="num"><strong>{s.goals || ''}</strong></td>
                    {d.trackAssists && <td className="num">{s.assists || ''}</td>}
                    <td className="num">{s.ownGoals || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="small muted">Autogol se ne broji kao postignuti pogodak. Ime igrača otvara njegovu statistiku kroz godine.</p>
            </div>
          )
        )}
      </div>
    </Modal>
  );
}

const minutesBetween = (a: string, b: string) => Math.max(0, Math.round((+new Date(b) - +new Date(a)) / 60_000));

/**
 * Početak i kraj utakmice. Kraj se ne zna unaprijed (nadoknada), pa ga voditelj ili sudac
 * zabilježi gumbom – tada se i zauzeće terena svede na stvarno trajanje.
 */
function MatchClock({ data, busy, onAction }: {
  data: MatchEventsData; busy: boolean; onAction: (fn: () => Promise<unknown>) => void;
}) {
  const m = data.match;
  const known = !!m.home_team_id && !!m.away_team_id;
  // Konačni rezultat: upisani, a ako ga nema, onaj iz zabilježenih golova.
  const current = data.score.recorded ?? data.score.fromEvents;
  const [kickoff, setKickoff] = useState('');
  const [score, setScore] = useState({ home: String(current.home), away: String(current.away) });
  const [editScore, setEditScore] = useState(false);

  if (m.status === 'finished') {
    if (!m.kickoff_at || !m.finished_at) return null;
    return (
      <div className="small muted">
        <Icon name="calendar" size={14} /> Odigrano {fmtTime(m.kickoff_at)} – {fmtTime(m.finished_at)} ({minutesBetween(m.kickoff_at, m.finished_at)} min)
      </div>
    );
  }
  if (!data.canScore) {
    return m.kickoff_at ? <div className="small muted"><Icon name="calendar" size={14} /> Počela u {fmtTime(m.kickoff_at)}</div> : null;
  }
  if (!known) return null;

  if (m.status === 'scheduled' || !m.kickoff_at) {
    return (
      <div className="card flat stack" style={{ padding: '.75rem' }}>
        <div className="form-grid">
          <label>Početak utakmice
            <input type="datetime-local" value={kickoff} onChange={(e) => setKickoff(e.target.value)} />
          </label>
          <button className="primary" disabled={busy}
            onClick={() => onAction(() => post(`/matches/${m.id}/start`, kickoff ? { at: fromLocalInput(kickoff) } : {}))}>
            {kickoff ? 'Upiši početak' : 'Utakmica počinje sada'}
          </button>
        </div>
        <p className="small muted">
          Prazno polje = početak je sada. Kraj se ne upisuje unaprijed: kad sudac odsvira kraj (s nadoknadom), stisni
          „Završi utakmicu". {m.match_minutes ? `Do tada je teren zauzet ${m.match_minutes} min od zakazanog početka.` : ''}
        </p>
        {m.status === 'live' && (
          <button disabled={busy} onClick={() => finish()}>Završi utakmicu bez upisanog početka</button>
        )}
      </div>
    );
  }

  function finish() {
    const body = editScore ? { homeScore: Number(score.home), awayScore: Number(score.away) } : {};
    const shown = editScore ? `${score.home} : ${score.away}` : `${current.home} : ${current.away}`;
    if (!confirm(`Završiti utakmicu?\n${sideName(m, 'home')} ${shown} ${sideName(m, 'away')}\nKonačan rezultat ulazi u tablicu, a kraj je ovaj trenutak.`)) return;
    onAction(() => post(`/matches/${m.id}/finish`, body));
  }

  return (
    <div className="card flat stack" style={{ padding: '.75rem' }}>
      <div className="row between">
        <span><span className="badge danger">● uživo</span> <span className="small muted">počela u {fmtTime(m.kickoff_at)}</span></span>
        <label className="check small"><input type="checkbox" checked={editScore} onChange={(e) => { setEditScore(e.target.checked); setScore({ home: String(current.home), away: String(current.away) }); }} /> Upiši konačni rezultat ručno</label>
      </div>
      {editScore && (
        <div className="form-grid">
          <label>{sideName(m, 'home')}<input type="number" min={0} max={999} value={score.home} onChange={(e) => setScore({ ...score, home: e.target.value })} /></label>
          <label>{sideName(m, 'away')}<input type="number" min={0} max={999} value={score.away} onChange={(e) => setScore({ ...score, away: e.target.value })} /></label>
        </div>
      )}
      <button className="primary" disabled={busy || (editScore && (score.home === '' || score.away === ''))} onClick={finish}>
        Završi utakmicu ({editScore ? `${score.home} : ${score.away}` : `${current.home} : ${current.away}`})
      </button>
      <p className="small muted">Kraj utakmice je trenutak kad stisneš gumb – nadoknada se tako sama uračuna, a teren se oslobodi ili produži prema stvarnom trajanju.</p>
    </div>
  );
}

/** Unos jednog gola: ekipa → strijelac → (asistent) → minuta. */
function GoalForm({ data, busy, onAdd }: {
  data: MatchEventsData; busy: boolean; onAdd: (body: Record<string, unknown>) => void;
}) {
  // Obrazac se prikazuje tek kad se obje ekipe znaju (u eliminaciji par ovisi o ranijem kolu).
  type Known = { id: string; name: string; players: Player[] };
  const home = data.teams.home as Known;
  const away = data.teams.away as Known;
  const [f, setF] = useState({ teamId: home.id, own: false, playerId: '', assistPlayerId: '', minute: '' });
  const side = (id: string) => (id === home.id ? home : away);
  const other = f.teamId === home.id ? away : home;
  // Kod autogola strijelac dolazi iz protivničke ekipe, a asistencije nema.
  const scorers = (f.own ? other : side(f.teamId)).players;
  const assists = side(f.teamId).players.filter((p) => p.id !== f.playerId);

  function submit(e: FormEvent) {
    e.preventDefault();
    onAdd({
      teamId: f.teamId,
      type: f.own ? 'own_goal' : 'goal',
      playerId: f.playerId || null,
      assistPlayerId: f.own ? null : f.assistPlayerId || null,
      minute: f.minute === '' ? null : Number(f.minute),
    });
    setF({ ...f, playerId: '', assistPlayerId: '', minute: '' });
  }

  return (
    <form className="card flat stack" onSubmit={submit}>
      <h3><Icon name="ball" /> Zabilježi gol</h3>
      <div className="form-grid">
        <label>Gol za
          <select value={f.teamId} onChange={(e) => setF({ ...f, teamId: e.target.value, playerId: '', assistPlayerId: '' })}>
            <option value={home.id}>{home.name}</option>
            <option value={away.id}>{away.name}</option>
          </select>
        </label>
        <label>Strijelac{f.own && <span className="small muted"> ({other.name})</span>}
          <select value={f.playerId} onChange={(e) => setF({ ...f, playerId: e.target.value, assistPlayerId: '' })}>
            <option value="">— nepoznat —</option>
            {scorers.map((p) => <option key={p.id} value={p.id}>{option(p)}</option>)}
          </select>
        </label>
        {data.trackAssists && !f.own && (
          <label>Asistencija
            <select value={f.assistPlayerId} onChange={(e) => setF({ ...f, assistPlayerId: e.target.value })}>
              <option value="">— bez asistencije —</option>
              {assists.map((p) => <option key={p.id} value={p.id}>{option(p)}</option>)}
            </select>
          </label>
        )}
        <label>Minuta<input type="number" min={0} max={200} value={f.minute} placeholder="npr. 23"
          onChange={(e) => setF({ ...f, minute: e.target.value })} /></label>
        <label className="check" style={{ alignSelf: 'center' }}>
          <input type="checkbox" checked={f.own} onChange={(e) => setF({ ...f, own: e.target.checked, playerId: '', assistPlayerId: '' })} />
          <span>Autogol</span>
        </label>
        <button className="primary" disabled={busy}>Dodaj gol</button>
      </div>
      <p className="small muted">
        Rezultat se preračuna iz zabilježenih golova. {!data.trackAssists && 'Ovo natjecanje ne bilježi asistencije. '}
        Autogol se u rezultatu pripisuje odabranoj ekipi, a strijelcu se vodi odvojeno.
      </p>
    </form>
  );
}
