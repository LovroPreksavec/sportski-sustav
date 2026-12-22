import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError, del, get, post, put, type League, type LeagueFees, type LeagueScorers, type Match, type Series, type Standing, type Team, type Venue } from '../api';
import { useAuth } from '../auth';
import { Empty, ErrorBox, Loading, Modal, StatusBadge } from '../components/ui';
import { fmtDateTime, fmtMoney, fromLocalInput, seasonLabel, teamFormat, toLocalInput, useLoad } from '../util';
import { Icon } from '../components/Icon';
import ApplyTeam from '../components/ApplyTeam';
import Applications from '../components/Applications';
import MatchEvents from '../components/MatchEvents';

type Tab = 'tablica' | 'utakmice' | 'strijelci' | 'prijave' | 'ekipe' | 'raspored' | 'kotizacija' | 'problemi';
/** Imena strijelaca po utakmici (matchId -> ekipe), za prikaz uz rezultat. */
type MatchScorers = Record<string, { home: string[]; away: string[] }>;
interface Issue { issue: 'unscheduled' | 'overdue' | 'venue_inactive'; match: Match }
interface Conflict { kind: string; message: string }
interface Ref { id: string; name: string }

export default function LeagueDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const nav = useNavigate();
  const org = user?.role === 'organizer';
  const [tab, setTab] = useState<Tab>('tablica');
  const [applying, setApplying] = useState(false);
  const league = useLoad(() => get<League>(`/leagues/${id}`), [id]);
  if (league.loading) return <Loading />;
  if (!league.data) return <ErrorBox msg={league.error || 'Liga ne postoji.'} />;
  const l = league.data;
  // Prijave su otvorene dok raspored nije generiran i natjecanje nije završeno.
  const applicationsOpen = (l.match_count ?? 0) === 0 && l.status !== 'finished';

  const tabs: [Tab, string][] = [['tablica', 'Tablica'], ['utakmice', 'Utakmice'], ['strijelci', 'Strijelci'],
    ...(org ? [['prijave', 'Prijave'], ['ekipe', 'Ekipe'], ['raspored', 'Raspored'], ['kotizacija', 'Kotizacija'], ['problemi', 'Konflikti']] as [Tab, string][] : [])];

  async function remove() {
    if (!confirm(`Obrisati ligu "${l.name}" i sve njezine utakmice?`)) return;
    await del(`/leagues/${l.id}`); nav('/lige');
  }

  return (
    <div className="stack">
      <div className="row between">
        <div><h1>{l.name}</h1><div className="muted">{l.sport} · sezona {seasonLabel(l)} · format ekipe {teamFormat(l)} · bodovanje {l.points_win}-{l.points_draw}-{l.points_loss} · {l.rounds === 2 ? 'dvokružni' : 'jednokružni'} sustav</div>
          {l.fee_enabled && <div className="small"><Icon name="coins" size={14} /> Kotizacija {fmtMoney(Number(l.fee_amount ?? 0), l.fee_currency)} po ekipi{l.fee_note ? ` · ${l.fee_note}` : ''}</div>}
          {(l.editions?.length ?? 0) > 1 && (
            <div className="row small" style={{ gap: '.4rem', marginTop: '.3rem' }}>
              <Icon name="trophy" size={14} /> <span className="muted">{l.series_name}:</span>
              {l.editions!.map((e) => (e.id === l.id
                ? <span key={e.id} className="badge ok">{e.season_label ?? e.season}</span>
                : <Link key={e.id} to={`/lige/${e.id}`} className="badge">{e.season_label ?? e.season}</Link>))}
            </div>
          )}</div>
        <div className="row">
          {!org && (applicationsOpen
            ? <button className="primary" onClick={() => setApplying(true)}><Icon name="users" size={16} /> Prijavi ekipu</button>
            : <span className="badge">Prijave su zatvorene</span>)}
          {org && <button className="danger" onClick={remove}>Obriši ligu</button>}
        </div>
      </div>
      {applying && <ApplyTeam league={l} onClose={() => setApplying(false)}
        onDone={() => { setApplying(false); league.reload(); alert('Prijava je poslana. Ekipu vodiš kao kapetan, a organizator će potvrditi ulazak u natjecanje.'); }} />}
      <div className="tabs" role="tablist">
        {tabs.map(([t, label]) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{label}</button>)}
      </div>
      {tab === 'tablica' && <StandingsTab id={l.id} />}
      {tab === 'utakmice' && <MatchesTab league={l} org={org} />}
      {tab === 'strijelci' && <ScorersTab id={l.id} />}
      {tab === 'prijave' && <Applications league={l} onChange={league.reload} />}
      {tab === 'ekipe' && <TeamsTab league={l} onChange={league.reload} />}
      {tab === 'raspored' && <ScheduleTab league={l} onChange={league.reload} />}
      {tab === 'kotizacija' && <FeesTab league={l} onChange={league.reload} />}
      {tab === 'problemi' && <IssuesTab id={l.id} />}
    </div>
  );
}

function StandingsTab({ id }: { id: string }) {
  const s = useLoad(() => get<Standing[]>(`/leagues/${id}/standings`), [id], 10000); // osvježava se uživo
  if (s.loading) return <Loading />;
  if (!s.data?.length) return <Empty>Dodajte ekipe i generirajte raspored.</Empty>;
  return (
    <div className="card table-wrap">
      <table>
        <thead><tr><th>#</th><th>Ekipa</th><th className="num">O</th><th className="num">P</th><th className="num">N</th><th className="num">I</th><th className="num">G+</th><th className="num">G−</th><th className="num">GR</th><th className="num">Bod</th></tr></thead>
        <tbody>
          {s.data.map((r, i) => (
            <tr key={r.teamId}>
              <td>{i + 1}</td><td><strong>{r.name}</strong></td>
              <td className="num">{r.played}</td><td className="num">{r.won}</td><td className="num">{r.drawn}</td><td className="num">{r.lost}</td>
              <td className="num">{r.goalsFor}</td><td className="num">{r.goalsAgainst}</td><td className="num">{r.goalDiff > 0 ? '+' : ''}{r.goalDiff}</td>
              <td className="num"><strong>{r.points}</strong></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small muted">O = odigrano, P = pobjede, N = neriješeno, I = izgubljeno, GR = gol-razlika. Osvježava se svakih 10 s.</p>
    </div>
  );
}

function MatchesTab({ league, org }: { league: League; org: boolean }) {
  // Uz raspored stižu i imena strijelaca, pa se uz rezultat odmah vidi tko je zabio.
  const m = useLoad(() => Promise.all([
    get<Match[]>(`/leagues/${league.id}/matches`),
    get<MatchScorers>(`/leagues/${league.id}/events`),
  ]), [league.id], 10000);
  const [edit, setEdit] = useState<Match | null>(null);
  const [flow, setFlow] = useState<Match | null>(null);
  if (m.loading) return <Loading />;
  const [matches, scorers] = m.data ?? [[], {}];
  if (!matches.length) return <Empty>Raspored još nije generiran.</Empty>;
  const rounds = [...new Set(matches.map((x) => x.round))];
  return (
    <div className="stack">
      <ErrorBox msg={m.error} />
      {rounds.map((r) => (
        <div className="card" key={r}>
          <h3>{r}. kolo</h3>
          <div className="table-wrap"><table><tbody>
            {matches.filter((x) => x.round === r).map((x) => {
              const sc = scorers[x.id];
              return (
                <tr key={x.id}>
                  <td className="muted">{fmtDateTime(x.starts_at)}</td>
                  <td>
                    <strong>{x.home_name}</strong> – <strong>{x.away_name}</strong>
                    {sc && (sc.home.length > 0 || sc.away.length > 0) && (
                      <div className="scorers">
                        <Icon name="ball" size={14} />
                        <span>{[sc.home.join(', '), sc.away.join(', ')].filter(Boolean).join(' · ')}</span>
                      </div>
                    )}
                  </td>
                  <td className="num">{x.home_score !== null ? `${x.home_score} : ${x.away_score}` : ''}</td>
                  <td className="muted hide-sm">{x.venue_name ?? '—'}</td>
                  <td className="muted hide-sm">{x.referee_name ?? 'bez suca'}</td>
                  <td><StatusBadge status={x.status} /></td>
                  <td><button className="sm" onClick={() => setFlow(x)} title="Tijek utakmice i statistika">
                    <Icon name="ball" size={14} /> Tijek</button></td>
                  {org && <td><button className="sm" onClick={() => setEdit(x)} disabled={x.status === 'finished'}>Termin</button></td>}
                </tr>
              );
            })}
          </tbody></table></div>
        </div>
      ))}
      {edit && <SlotModal match={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); m.reload(); }} />}
      {flow && <MatchEvents matchId={flow.id} onClose={() => setFlow(null)} onChanged={m.reload} />}
    </div>
  );
}

/**
 * Strijelci i asistenti natjecanja – zbroj onoga što je zabilježeno u tijeku utakmica.
 * Ime igrača vodi na njegovu statistiku kroz godine.
 */
function ScorersTab({ id }: { id: string }) {
  const q = useLoad(() => get<LeagueScorers>(`/leagues/${id}/scorers`), [id], 15000);
  if (q.loading) return <Loading />;
  if (!q.data) return <ErrorBox msg={q.error} />;
  const d = q.data;
  if (!d.rows.length) return <Empty>Još nije zabilježen nijedan gol. Golove unosi organizator u kartici „Utakmice" → „Tijek".</Empty>;
  return (
    <div className="card table-wrap">
      <table>
        <thead><tr>
          <th>#</th><th>Igrač</th><th className="hide-sm">Ekipa</th>
          <th className="num" title="Utakmica s učinkom">U</th>
          <th className="num"><Icon name="ball" size={14} /> Golovi</th>
          {d.trackAssists && <th className="num"><Icon name="assist" size={14} /> Asist.</th>}
          <th className="num" title="Autogolovi">ag</th>
        </tr></thead>
        <tbody>
          {d.rows.map((r, i) => (
            <tr key={r.playerId}>
              <td>{i + 1}</td>
              <td><Link to={`/igraci/${r.playerId}`}><strong>{r.shirtNumber ? `${r.shirtNumber}. ` : ''}{r.playerName}</strong></Link></td>
              <td className="muted hide-sm">{r.teamName ?? '—'}</td>
              <td className="num">{r.matches}</td>
              <td className="num"><strong>{r.goals}</strong></td>
              {d.trackAssists && <td className="num">{r.assists}</td>}
              <td className="num">{r.ownGoals || ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small muted">
        „U" je broj utakmica u kojima je igrač zabio ili asistirao. Autogol se ne broji kao postignuti pogodak.
      </p>
    </div>
  );
}

function SlotModal({ match, onClose, onSaved }: { match: Match; onClose: () => void; onSaved: () => void }) {
  const venues = useLoad(() => get<Venue[]>('/venues'), []);
  const referees = useLoad(() => get<Ref[]>('/users/by-role/referee'), []);
  const def = match.starts_at ?? new Date(Date.now() + 86400000).toISOString();
  const [f, setF] = useState({
    venueId: match.venue_id ?? '', start: toLocalInput(def),
    end: toLocalInput(match.ends_at ?? new Date(+new Date(def) + 5400000).toISOString()), refereeId: match.referee_id ?? '',
  });
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [error, setError] = useState('');

  const body = () => ({ venueId: f.venueId || venues.data?.[0]?.id, startsAt: fromLocalInput(f.start), endsAt: fromLocalInput(f.end), refereeId: f.refereeId || null });
  useEffect(() => { // živa provjera konflikata dok korisnik bira termin
    const t = setTimeout(() => {
      if (!venues.data) return;
      post<Conflict[]>(`/matches/${match.id}/check-slot`, body()).then(setConflicts).catch(() => setConflicts([]));
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f, venues.data]);

  async function save(e: FormEvent) {
    e.preventDefault(); setError('');
    try { await put(`/matches/${match.id}/schedule`, body()); onSaved(); }
    catch (err) { setError(err instanceof ApiError ? err.message : 'Greška.'); }
  }
  return (
    <Modal title={`${match.home_name} – ${match.away_name}`} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <label>Teren
          <select value={f.venueId || venues.data?.[0]?.id || ''} onChange={(e) => setF({ ...f, venueId: e.target.value })}>
            {venues.data?.filter((v) => v.active).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
        <div className="form-grid">
          <label>Početak<input type="datetime-local" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} required /></label>
          <label>Kraj<input type="datetime-local" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} required /></label>
        </div>
        <label>Sudac
          <select value={f.refereeId} onChange={(e) => setF({ ...f, refereeId: e.target.value })}>
            <option value="">— bez suca —</option>
            {referees.data?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
        {conflicts.map((c, i) => <div key={i} className="alert error"><Icon name="alert" /> {c.message}</div>)}
        {!conflicts.length && <div className="alert info"><Icon name="checkCircle" /> Termin je slobodan.</div>}
        <ErrorBox msg={error} />
        <div className="row"><button className="primary" disabled={conflicts.length > 0}>Spremi termin</button><button type="button" onClick={onClose}>Odustani</button></div>
      </form>
    </Modal>
  );
}

/** Format ekipe (10+1, 5+1, 5+0…) – po njemu se provjerava je li prva postava ekipe potpuna. */
function FormatCard({ league, onChange }: { league: League; onChange: () => void }) {
  const [f, setF] = useState({ outfieldPlayers: league.outfield_players, hasGoalkeeper: league.has_goalkeeper });
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const dirty = f.outfieldPlayers !== league.outfield_players || f.hasGoalkeeper !== league.has_goalkeeper;

  async function save(e: FormEvent) {
    e.preventDefault(); setError(''); setMsg('');
    try { await put(`/leagues/${league.id}/format`, f); setMsg('Format je spremljen.'); onChange(); }
    catch (err) { setError((err as Error).message); }
  }
  return (
    <form className="card stack" onSubmit={save}>
      <h3>Format ekipe</h3>
      <p className="muted small">
        Koliko je igrača u polju i igra li se s vratarom. Iz toga ekipe vide koliko igrača ide u prvu postavu,
        pa se njihova formacija (npr. {f.outfieldPlayers === 5 ? '2-1-2' : '4-3-3'}) može provjeriti.
      </p>
      <div className="form-grid">
        <label>Igrača u polju
          <input type="number" min={1} max={10} value={f.outfieldPlayers}
            onChange={(e) => setF({ ...f, outfieldPlayers: +e.target.value })} />
        </label>
        <label className="check" style={{ alignSelf: 'center' }}>
          <input type="checkbox" checked={f.hasGoalkeeper} onChange={(e) => setF({ ...f, hasGoalkeeper: e.target.checked })} />
          <span>Igra se s vratarom</span>
        </label>
        <div><div className="small muted">Format</div><div className="stat" style={{ fontSize: '1.4rem' }}>{f.outfieldPlayers}+{f.hasGoalkeeper ? 1 : 0}</div></div>
        <button className="primary" disabled={!dirty}>Spremi format</button>
      </div>
      {msg && <div className="alert info">{msg}</div>}
      <ErrorBox msg={error} />
    </form>
  );
}

const NEW_SERIES = '__novi__';

/**
 * Sezona i ciklus turnira.
 *
 * Turnir koji se održava svake godine ima po jedno izdanje (ligu) u svakoj sezoni. Kad su izdanja
 * vezana na isti ciklus, statistika igrača se čita kroz godine, a prošlogodišnji turnir se jasno
 * razlikuje od ovogodišnjeg.
 */
function SeasonCard({ league, onChange }: { league: League; onChange: () => void }) {
  const all = useLoad(() => get<Series[]>('/series'), []);
  const [f, setF] = useState({
    seriesId: league.series_id ?? '', seriesName: '',
    season: league.season, seasonLabel: league.season_label ?? '', trackAssists: league.track_assists,
  });
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const creating = f.seriesId === NEW_SERIES;

  async function save(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setMsg('');
    try {
      await put(`/leagues/${league.id}/season`, {
        seriesId: creating || !f.seriesId ? null : f.seriesId,
        seriesName: creating ? f.seriesName.trim() : null,
        season: f.season, seasonLabel: f.seasonLabel.trim() || null, trackAssists: f.trackAssists,
      });
      setMsg('Sezona je spremljena.'); onChange(); all.reload();
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <form className="card stack" onSubmit={save}>
      <h3><Icon name="trophy" /> Sezona i ciklus turnira</h3>
      <p className="muted small">
        Godišnji turniri imaju po jedno izdanje u svakoj sezoni. Veži izdanja na isti ciklus
        i statistika igrača se prikazuje kroz godine, a prošlogodišnji rezultati ostaju odvojeni od ovogodišnjih.
      </p>
      <div className="form-grid">
        <label>Ciklus turnira
          <select value={f.seriesId} onChange={(e) => setF({ ...f, seriesId: e.target.value })}>
            <option value="">— samostalno natjecanje —</option>
            {all.data?.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.editions.length} izdanja)</option>)}
            <option value={NEW_SERIES}>+ novi ciklus…</option>
          </select>
        </label>
        {creating && (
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
        <button className="primary" disabled={busy}>Spremi sezonu</button>
      </div>
      {msg && <div className="alert info">{msg}</div>}
      <ErrorBox msg={error} />
    </form>
  );
}

function TeamsTab({ league, onChange }: { league: League; onChange: () => void }) {
  const all = useLoad(() => get<Team[]>('/teams'), []);
  const [sel, setSel] = useState<Set<string>>(new Set(league.teams?.map((t) => t.id)));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const locked = (league.match_count ?? 0) > 0 || league.status !== 'draft';
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });

  async function save() {
    try { await put(`/leagues/${league.id}/teams`, { teamIds: [...sel] }); setMsg({ ok: true, text: 'Ekipe spremljene.' }); onChange(); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }
  async function generate() {
    try { const r = await post<{ matches: number }>(`/leagues/${league.id}/generate`); setMsg({ ok: true, text: `Generirano ${r.matches} utakmica.` }); onChange(); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }
  async function reset() {
    if (!confirm('Obrisati sve utakmice i rezervacije ove lige?')) return;
    await del(`/leagues/${league.id}/matches`); onChange(); setMsg({ ok: true, text: 'Raspored obrisan.' });
  }
  if (all.loading) return <Loading />;
  return (
    <div className="stack">
      <SeasonCard league={league} onChange={onChange} />
      <FormatCard league={league} onChange={onChange} />
      <div className="card stack">
      <p className="muted">Odaberite ekipe u ligi, spremite, pa generirajte parove (round-robin). Ekipe se mogu i same prijaviti (kartica „Prijave").</p>
      {!all.data?.length && <Empty>Prvo dodajte ekipe u izborniku „Ekipe".</Empty>}
      <div className="grid">
        {all.data?.map((t) => (
          <label key={t.id} className="row" style={{ cursor: 'pointer', color: 'var(--text)', fontSize: '1rem' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={sel.has(t.id)} disabled={locked} onChange={() => toggle(t.id)} />{t.name}
          </label>
        ))}
      </div>
      {msg && <div className={`alert ${msg.ok ? 'info' : 'error'}`}>{msg.text}</div>}
      <div className="row">
        <button disabled={locked} onClick={save}>Spremi ekipe</button>
        <button className="primary" disabled={locked || sel.size < 2} onClick={generate}>Generiraj parove ({sel.size} ekipa)</button>
        {locked && <button className="danger" onClick={reset}>Poništi raspored</button>}
      </div>
      </div>
    </div>
  );
}

function ScheduleTab({ league, onChange }: { league: League; onChange: () => void }) {
  const venues = useLoad(() => get<Venue[]>('/venues'), []);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [f, setF] = useState({ startDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10), dailyStart: '17:00', dailyEnd: '21:00', slotMinutes: 90, gapMinutes: 15, weekdays: [1, 2, 3, 4, 5] });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const DAYS = ['Ned', 'Pon', 'Uto', 'Sri', 'Čet', 'Pet', 'Sub'];

  async function run(e: FormEvent) {
    e.preventDefault(); setBusy(true); setMsg(null);
    try {
      const r = await post<{ scheduled: number; unscheduled: number }>(`/leagues/${league.id}/autoschedule`, {
        ...f, venueIds: [...sel], timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      setMsg({ ok: r.unscheduled === 0, text: `Raspoređeno ${r.scheduled}, neraspoređeno ${r.unscheduled}.${r.unscheduled ? ' Produljite razdoblje ili dodajte teren.' : ''}` });
      onChange();
    } catch (err) { setMsg({ ok: false, text: (err as Error).message }); }
    finally { setBusy(false); }
  }
  return (
    <form className="card stack" onSubmit={run}>
      <p className="muted">Sustav sam traži slobodne termine, pazi da ekipa ne igra dvaput odjednom i preskače zauzete terene.</p>
      <div><strong className="small muted">Tereni</strong>
        <div className="row">{venues.data?.filter((v) => v.active).map((v) => (
          <label key={v.id} className="row" style={{ color: 'var(--text)', fontSize: '1rem' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={sel.has(v.id)} onChange={() => setSel((s) => { const n = new Set(s); if (!n.delete(v.id)) n.add(v.id); return n; })} />{v.name}
          </label>))}</div></div>
      <div className="form-grid">
        <label>Od datuma<input type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} required /></label>
        <label>Dnevno od<input type="time" value={f.dailyStart} onChange={(e) => setF({ ...f, dailyStart: e.target.value })} /></label>
        <label>Dnevno do<input type="time" value={f.dailyEnd} onChange={(e) => setF({ ...f, dailyEnd: e.target.value })} /></label>
        <label>Trajanje (min)<input type="number" min={15} max={240} value={f.slotMinutes} onChange={(e) => setF({ ...f, slotMinutes: +e.target.value })} /></label>
        <label>Pauza (min)<input type="number" min={0} max={120} value={f.gapMinutes} onChange={(e) => setF({ ...f, gapMinutes: +e.target.value })} /></label>
      </div>
      <div className="row">{DAYS.map((d, i) => (
        <label key={d} className="row" style={{ color: 'var(--text)', fontSize: '1rem' }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={f.weekdays.includes(i)}
            onChange={() => setF({ ...f, weekdays: f.weekdays.includes(i) ? f.weekdays.filter((x) => x !== i) : [...f.weekdays, i] })} />{d}
        </label>))}</div>
      {msg && <div className={`alert ${msg.ok ? 'info' : 'error'}`}>{msg.text}</div>}
      <div><button className="primary" disabled={busy || !sel.size || !f.weekdays.length || !(league.match_count ?? 0)}>
        {busy ? 'Raspoređujem…' : 'Automatski rasporedi utakmice'}</button>
        {!(league.match_count ?? 0) && <span className="small muted"> Prvo generirajte parove (kartica Ekipe).</span>}</div>
    </form>
  );
}

function IssuesTab({ id }: { id: string }) {
  const q = useLoad(() => get<Issue[]>(`/leagues/${id}/issues`), [id], 15000);
  if (q.loading) return <Loading />;
  if (!q.data?.length) return <div className="alert info"><Icon name="checkCircle" /> Nema problema: sve su utakmice raspoređene i na ispravnim terenima.</div>;
  const label = { unscheduled: ['Bez termina', 'warn'], overdue: ['Termin prošao, nema rezultata', 'danger'], venue_inactive: ['Teren je deaktiviran', 'danger'] } as const;
  return (
    <div className="card table-wrap"><table><tbody>
      {q.data.map(({ issue, match }) => (
        <tr key={match.id}>
          <td>{match.round}. kolo</td><td><strong>{match.home_name}</strong> – <strong>{match.away_name}</strong></td>
          <td className="muted">{fmtDateTime(match.starts_at)}</td>
          <td><span className={`badge ${label[issue][1]}`}>{label[issue][0]}</span></td>
        </tr>
      ))}
    </tbody></table></div>
  );
}

const FEE_BADGE: Record<string, [string, string]> = {
  paid: ['ok', 'Plaćeno'], partial: ['warn', 'Djelomično'], unpaid: ['danger', 'Nije plaćeno'], 'n/a': ['', '—'],
};

/** Kotizacija: postavke + evidencija uplata po ekipi. Opcionalno – isključeno se nigdje ne nameće. */
function FeesTab({ league, onChange }: { league: League; onChange: () => void }) {
  const fees = useLoad(() => get<LeagueFees>(`/leagues/${league.id}/fees`), [league.id]);
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState({
    feeEnabled: !!league.fee_enabled, feeAmount: Number(league.fee_amount ?? 0),
    feeCurrency: league.fee_currency ?? 'EUR', feeNote: league.fee_note ?? '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function saveSettings(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { await put(`/leagues/${league.id}/fee`, f); setEdit(false); onChange(); fees.reload(); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  if (fees.loading) return <Loading />;
  const d = fees.data;
  if (!d) return <ErrorBox msg={fees.error} />;
  const cur = d.feeCurrency;

  return (
    <div className="stack">
      <div className="card">
        <div className="row between">
          <h2><Icon name="coins" /> Kotizacija</h2>
          {!edit && <button className="sm" onClick={() => setEdit(true)}>Promijeni</button>}
        </div>
        {!edit ? (
          d.feeEnabled ? (
            <p>Naplaćuje se <strong>{fmtMoney(d.feeAmount, cur)}</strong> po ekipi.{d.feeNote ? <> Namjena: {d.feeNote}.</> : null}</p>
          ) : (
            <p className="muted">Kotizacija se ne naplaćuje. Školska i besplatna natjecanja je ne trebaju; uključi je za klupske i ulične turnire (nagrade, suci, proslava).</p>
          )
        ) : (
          <form className="stack" onSubmit={saveSettings}>
            <label className="check">
              <input type="checkbox" checked={f.feeEnabled} onChange={(e) => setF({ ...f, feeEnabled: e.target.checked })} />
              <span>Naplaćuje se kotizacija</span>
            </label>
            {f.feeEnabled && (
              <div className="form-grid">
                <label>Iznos po ekipi<input type="number" min={0} step="0.01" value={f.feeAmount} onChange={(e) => setF({ ...f, feeAmount: +e.target.value })} /></label>
                <label>Valuta<input value={f.feeCurrency} maxLength={8} onChange={(e) => setF({ ...f, feeCurrency: e.target.value.toUpperCase() })} /></label>
                <label>Čemu služi<input value={f.feeNote} maxLength={300} placeholder="nagrade, suci, proslava…" onChange={(e) => setF({ ...f, feeNote: e.target.value })} /></label>
              </div>
            )}
            <ErrorBox msg={error} />
            <div className="row">
              <button className="primary" disabled={busy}>Spremi</button>
              <button type="button" onClick={() => { setEdit(false); setError(''); }}>Odustani</button>
            </div>
            <p className="small muted">Isključivanje ne briše već evidentirane uplate.</p>
          </form>
        )}
      </div>

      {d.feeEnabled && (
        <>
          <div className="card">
            <div className="fee-sum">
              <div><div className="small muted">Očekivano</div><div className="v">{fmtMoney(d.summary.expected, cur)}</div></div>
              <div><div className="small muted">Prikupljeno</div><div className="v" style={{ color: 'var(--ok)' }}>{fmtMoney(d.summary.collected, cur)}</div></div>
              <div><div className="small muted">Preostaje</div><div className="v" style={{ color: d.summary.outstanding ? 'var(--danger)' : 'var(--ok)' }}>{fmtMoney(d.summary.outstanding, cur)}</div></div>
              <div><div className="small muted">Ekipa</div><div className="v">{d.summary.teamCount}</div></div>
            </div>
          </div>
          <div className="card">
            <h3>Uplate po ekipama</h3>
            {!d.teams.length ? <Empty>Dodajte ekipe u ligu.</Empty> : (
              <div className="table-wrap"><table>
                <thead><tr><th>Ekipa</th><th className="num">Uplaćeno</th><th>Status</th><th className="hide-sm">Bilješka</th><th></th></tr></thead>
                <tbody>
                  {d.teams.map((t) => <FeeRow key={t.teamId} leagueId={league.id} team={t} amount={d.feeAmount} currency={cur} onSaved={fees.reload} />)}
                </tbody>
              </table></div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function FeeRow({ leagueId, team, amount, currency, onSaved }: {
  leagueId: string; team: LeagueFees['teams'][number]; amount: number; currency: string; onSaved: () => void;
}) {
  const [paid, setPaid] = useState(team.paid);
  const [note, setNote] = useState(team.note ?? '');
  const [busy, setBusy] = useState(false);
  const dirty = paid !== team.paid || note !== (team.note ?? '');
  const [badge, label] = FEE_BADGE[team.status] ?? ['', team.status];

  async function save(value = paid) {
    setBusy(true);
    try { await put(`/leagues/${leagueId}/fees/${team.teamId}`, { paid: value, note: note || null }); onSaved(); }
    finally { setBusy(false); }
  }

  return (
    <tr>
      <td><strong>{team.name}</strong>{team.paidAt && <div className="small muted">{fmtDateTime(team.paidAt)}</div>}</td>
      <td className="num"><input type="number" min={0} step="0.01" value={paid} style={{ width: 100 }}
        onChange={(e) => setPaid(+e.target.value)} aria-label={`Uplaćeno – ${team.name}`} /></td>
      <td><span className={`badge ${badge}`}>{label}</span></td>
      <td className="hide-sm"><input value={note} maxLength={300} placeholder="npr. gotovina"
        onChange={(e) => setNote(e.target.value)} aria-label={`Bilješka – ${team.name}`} /></td>
      <td className="row" style={{ gap: '.4rem' }}>
        {dirty && <button className="sm primary" disabled={busy} onClick={() => save()}>Spremi</button>}
        {!dirty && team.status !== 'paid' && amount > 0 &&
          <button className="sm" disabled={busy} onClick={() => { setPaid(amount); save(amount); }}>Plaćeno {fmtMoney(amount, currency)}</button>}
      </td>
    </tr>
  );
}
