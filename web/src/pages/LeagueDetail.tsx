import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ApiError, del, get, post, put, setShareToken,
  type BracketMatch, type BracketView, type League, type LeagueFees, type LeagueFormat, type LeagueScorers,
  type Match, type Series, type Standing, type Team, type Venue, type Visibility,
} from '../api';
import { Empty, ErrorBox, Loading, MatchStatus, Modal, MoneyInput, StatusBadge } from '../components/ui';
import {
  FORMAT_HINT, FORMAT_LABEL, VISIBILITY_HINT, VISIBILITY_LABEL,
  fmtDateTime, fmtMoney, fmtTime, fromLocalInput, hasPage, seasonLabel, sideName, teamFormat, toLocalInput, useLoad,
} from '../util';
import { usePrefs } from '../prefs';
import { Icon } from '../components/Icon';
import ApplyTeam from '../components/ApplyTeam';
import Applications from '../components/Applications';
import MatchEvents from '../components/MatchEvents';
import { AboutTab, Cover } from '../components/LeaguePage';

type Tab = 'o-turniru' | 'tablica' | 'zdrijeb' | 'utakmice' | 'strijelci' | 'prijave' | 'ekipe' | 'raspored' | 'kotizacija' | 'problemi';
/** Imena strijelaca po utakmici (matchId -> ekipe), za prikaz uz rezultat. */
type MatchScorers = Record<string, { home: string[]; away: string[] }>;
interface Issue { issue: 'unscheduled' | 'overdue' | 'venue_inactive' | 'needs_winner'; match: Match }
interface Conflict { kind: string; message: string }
interface Ref { id: string; name: string }

export default function LeagueDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const [params] = useSearchParams();
  // Poveznica na turnir koji se dijeli nosi token; pamti se do kraja sesije preglednika.
  const shared = params.get('token');
  useEffect(() => { if (shared) setShareToken(shared); }, [shared]);
  // Bez odabira se otvara prva kartica (O turniru, kad stranica ima sadržaj).
  const [tab, setTab] = useState<Tab | null>(null);
  const { leagueTab } = usePrefs();
  const [applying, setApplying] = useState(false);
  const league = useLoad(() => get<League>(`/leagues/${id}`), [id, shared]);
  if (league.loading) return <Loading />;
  if (!league.data) return <ErrorBox msg={league.error || 'Natjecanje ne postoji ili vam nije dostupno.'} />;
  const l = league.data;
  // Turnir vodi njegov vlasnik; globalni organizator vodi sve.
  const org = !!l.can_manage;
  // Prijave su otvorene dok raspored nije generiran i natjecanje nije završeno.
  const applicationsOpen = (l.match_count ?? 0) === 0 && l.status !== 'finished';
  const hasBracket = l.format !== 'league';

  const page = hasPage(l);
  const tabs: [Tab, string][] = [
    ...(page ? [['o-turniru', 'O turniru']] as [Tab, string][] : []),
    ...(l.format === 'knockout' ? [] : [['tablica', 'Tablica']] as [Tab, string][]),
    ...(hasBracket ? [['zdrijeb', 'Ždrijeb']] as [Tab, string][] : []),
    ['utakmice', 'Utakmice'], ['strijelci', 'Strijelci'],
    ...(org ? [['prijave', 'Prijave'], ['ekipe', 'Ekipe'], ['raspored', 'Raspored'], ['kotizacija', 'Kotizacija'], ['problemi', 'Konflikti']] as [Tab, string][] : []),
    // Voditelj praznu stranicu nalazi na kraju, da je može ispuniti.
    ...(!page && org ? [['o-turniru', 'Stranica turnira']] as [Tab, string][] : [])];
  // Redom: odabrana kartica, ona iz Postavki, pa prva (eliminacija nema tablicu i kreće od ždrijeba).
  const current: Tab = [tab, leagueTab].map((want) => tabs.find(([t]) => t === want)?.[0]).find(Boolean) ?? tabs[0][0];

  async function remove() {
    if (!confirm(`Obrisati ligu "${l.name}" i sve njezine utakmice?`)) return;
    await del(`/leagues/${l.id}`); nav('/lige');
  }

  return (
    <div className="stack">
      <Cover id={l.cover_image_id} />
      <div className="row between">
        <div><h1>{l.name}</h1><div className="muted">{l.sport} · sezona {seasonLabel(l)} · format ekipe {teamFormat(l)}{l.format === 'knockout' ? '' : ` · bodovanje ${l.points_win}-${l.points_draw}-${l.points_loss}`}</div>
          <div className="row small" style={{ gap: '.4rem', marginTop: '.2rem' }}>
            <span className="badge"><Icon name="bracket" size={14} /> {FORMAT_LABEL[l.format]}</span>
            {l.visibility !== 'public' && (
              <span className="badge warn">
                <Icon name={l.visibility === 'link' ? 'link' : 'lock'} size={14} /> {VISIBILITY_LABEL[l.visibility]}
              </span>
            )}
            {l.owner_name && <span className="muted">vodi {l.owner_name}{org ? ' (vi)' : ''}</span>}
            {l.location_name && (
              <button className="link small" onClick={() => setTab('o-turniru')}><Icon name="pin" size={14} /> {l.location_name}</button>
            )}
          </div>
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
          {!org && (l.my_application
            // Na isto natjecanje se šalje samo jedna prijava – umjesto gumba stoji njezino stanje.
            ? <span className={`badge${l.my_application.status === 'approved' ? ' ok' : ''}`}>
                <Icon name={l.my_application.status === 'approved' ? 'checkCircle' : 'calendar'} size={14} /> {l.my_application.team_name}:{' '}
                {l.my_application.status === 'approved' ? 'prijava prihvaćena' : 'prijava čeka odluku'}
              </span>
            : !applicationsOpen
              ? <span className="badge">Prijave su zatvorene</span>
              : l.can_apply === false
                ? <span className="badge" title="Za novi pokušaj se javi organizatoru.">Iskorišteni su svi pokušaji prijave</span>
                : <button className="primary" onClick={() => setApplying(true)}><Icon name="users" size={16} /> Prijavi ekipu</button>)}
          {org && <button className="danger" onClick={remove}>Obriši turnir</button>}
        </div>
      </div>
      {applying && <ApplyTeam league={l} onClose={() => setApplying(false)}
        onDone={() => { setApplying(false); league.reload(); alert('Prijava je poslana. Ekipu vodiš kao kapetan, a organizator će potvrditi ulazak u natjecanje.'); }} />}
      <div className="tabs" role="tablist">
        {tabs.map(([t, label]) => <button key={t} role="tab" aria-selected={current === t} onClick={() => setTab(t)}>{label}</button>)}
      </div>
      {current === 'o-turniru' && <AboutTab league={l} onChange={league.reload} />}
      {current === 'tablica' && <StandingsTab league={l} />}
      {current === 'zdrijeb' && <BracketTab league={l} org={org} />}
      {current === 'utakmice' && <MatchesTab league={l} org={org} />}
      {current === 'strijelci' && <ScorersTab id={l.id} />}
      {current === 'prijave' && <Applications league={l} onChange={league.reload} />}
      {current === 'ekipe' && <TeamsTab league={l} onChange={league.reload} />}
      {current === 'raspored' && <ScheduleTab league={l} onChange={league.reload} />}
      {current === 'kotizacija' && <FeesTab league={l} onChange={league.reload} />}
      {current === 'problemi' && <IssuesTab id={l.id} />}
    </div>
  );
}

function StandingsTab({ league }: { league: League }) {
  const s = useLoad(() => get<Standing[]>(`/leagues/${league.id}/standings`), [league.id], 10000); // osvježava se uživo
  // U kombiniranom formatu prvih nekoliko ekipa prelazi u eliminaciju.
  const qualify = league.format === 'hybrid' ? (league.knockout_teams ?? 0) : 0;
  if (s.loading) return <Loading />;
  if (!s.data?.length) return <Empty>Dodajte ekipe i generirajte raspored.</Empty>;
  return (
    <div className="card table-wrap">
      <table>
        <thead><tr><th>#</th><th>Ekipa</th><th className="num">O</th><th className="num">P</th><th className="num">N</th><th className="num">I</th><th className="num">G+</th><th className="num">G−</th><th className="num">GR</th><th className="num">Bod</th></tr></thead>
        <tbody>
          {s.data.map((r, i) => (
            <tr key={r.teamId}>
              <td>{i + 1}</td>
              <td><strong>{r.name}</strong>{i < qualify && <span className="badge ok" style={{ marginLeft: '.4rem' }}>prolazi</span>}</td>
              <td className="num">{r.played}</td><td className="num">{r.won}</td><td className="num">{r.drawn}</td><td className="num">{r.lost}</td>
              <td className="num">{r.goalsFor}</td><td className="num">{r.goalsAgainst}</td><td className="num">{r.goalDiff > 0 ? '+' : ''}{r.goalDiff}</td>
              <td className="num"><strong>{r.points}</strong></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small muted">
        O = odigrano, P = pobjede, N = neriješeno, I = izgubljeno, GR = gol-razlika. Osvježava se svakih 10 s.
        {qualify > 0 && ` Prvih ${qualify} s tablice prelazi u eliminaciju; utakmice eliminacije se u tablicu ne broje.`}
      </p>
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
  /** Naziv kola: ligaška faza ima broj, eliminacija ime (Polufinale, Finale…). */
  const roundTitle = (r: number) => {
    const inRound = matches.filter((x) => x.round === r);
    const labels = [...new Set(inRound.map((x) => x.label).filter(Boolean))];
    return labels.length ? labels.join(' i ') : `${r}. kolo`;
  };
  return (
    <div className="stack">
      <ErrorBox msg={m.error} />
      {rounds.map((r) => (
        <div className="card" key={r}>
          <h3>{roundTitle(r)}</h3>
          <div className="table-wrap"><table><tbody>
            {matches.filter((x) => x.round === r).map((x) => {
              const sc = scorers[x.id];
              return (
                <tr key={x.id}>
                  <td className="muted">{fmtDateTime(x.starts_at)}</td>
                  <td>
                    <strong>{sideName(x, 'home')}</strong> – <strong>{sideName(x, 'away')}</strong>
                    {sc && (sc.home.length > 0 || sc.away.length > 0) && (
                      <div className="scorers">
                        <Icon name="ball" size={14} />
                        <span>{[sc.home.join(', '), sc.away.join(', ')].filter(Boolean).join(' · ')}</span>
                      </div>
                    )}
                  </td>
                  <td className="num">
                    {x.home_score !== null ? `${x.home_score} : ${x.away_score}` : ''}
                    {x.home_pens != null && <div className="small muted">({x.home_pens} : {x.away_pens} jed.)</div>}
                  </td>
                  <td className="muted hide-sm">{x.venue_name ?? '—'}</td>
                  <td className="muted hide-sm">{x.referee_name ?? 'bez suca'}</td>
                  <td><MatchStatus m={x} /></td>
                  <td><button className="sm" onClick={() => setFlow(x)}
                    title={org ? 'Početak, kraj, rezultat i golovi' : 'Tijek utakmice i statistika'}>
                    <Icon name="ball" size={14} /> {org && x.status !== 'finished' ? 'Vodi utakmicu' : 'Tijek'}</button></td>
                  {org && <td><button className="sm" onClick={() => setEdit(x)}
                    disabled={x.status === 'finished' || !x.home_team_id || !x.away_team_id}
                    title={!x.home_team_id || !x.away_team_id ? 'Ekipe se znaju tek kad prethodno kolo završi.' : ''}>Termin</button></td>}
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
  // Upisuje se samo početak: kraj ovisi o nadoknadi, pa ga se bilježi gumbom „Završi utakmicu".
  const [f, setF] = useState({ venueId: match.venue_id ?? '', start: toLocalInput(def), refereeId: match.referee_id ?? '' });
  const minutes = match.match_minutes ?? 90;
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [error, setError] = useState('');

  const body = () => ({ venueId: f.venueId || venues.data?.[0]?.id, startsAt: fromLocalInput(f.start), refereeId: f.refereeId || null });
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
        <label>Početak<input type="datetime-local" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} required /></label>
        <p className="small muted">
          Kraj se ne upisuje – ovisi o sudačkoj nadoknadi. Teren se zauzme za {minutes} min (do{' '}
          {f.start ? fmtTime(new Date(+new Date(f.start) + minutes * 60_000).toISOString()) : '—'}), a stvarni kraj zabilježi
          gumb „Završi utakmicu" u tijeku utakmice. Trajanje se mijenja u kartici <em>Ekipe</em> → Format ekipe.
        </p>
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
  const [f, setF] = useState({ outfieldPlayers: league.outfield_players, hasGoalkeeper: league.has_goalkeeper, matchMinutes: league.match_minutes ?? 90 });
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const dirty = f.outfieldPlayers !== league.outfield_players || f.hasGoalkeeper !== league.has_goalkeeper
    || f.matchMinutes !== (league.match_minutes ?? 90);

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
        <label title={'Za toliko se zauzme teren kad se upiše samo početak; stvarni kraj bilježi gumb „Završi utakmicu".'}>Trajanje utakmice (min)
          <input type="number" min={10} max={300} value={f.matchMinutes} onChange={(e) => setF({ ...f, matchMinutes: +e.target.value })} />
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
    try {
      const r = await post<{ matches: number; leagueMatches: number; knockoutMatches: number }>(`/leagues/${league.id}/generate`);
      setMsg({ ok: true, text: r.knockoutMatches
        ? `Generirano ${r.matches} utakmica: ${r.leagueMatches} u ligaškoj fazi, ${r.knockoutMatches} u eliminaciji.`
        : `Generirano ${r.matches} utakmica.` });
      onChange();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }
  async function reset() {
    if (!confirm('Obrisati sve utakmice i rezervacije ove lige?')) return;
    await del(`/leagues/${league.id}/matches`); onChange(); setMsg({ ok: true, text: 'Raspored obrisan.' });
  }
  if (all.loading) return <Loading />;
  return (
    <div className="stack">
      <TournamentCard league={league} onChange={onChange} />
      <VisibilityCard league={league} onChange={onChange} />
      <SeasonCard league={league} onChange={onChange} />
      <FormatCard league={league} onChange={onChange} />
      <NewTeamCard league={league} onChange={() => { onChange(); all.reload(); }} locked={locked} />
      <div className="card stack">
      <p className="muted">
        Odaberite ekipe u turniru, spremite, pa generirajte raspored. Ekipe se mogu i same prijaviti (kartica „Prijave").
      </p>
      {!all.data?.length && <Empty>Još nema nijedne ekipe – dodajte je gore.</Empty>}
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
        <button className="primary" disabled={locked || sel.size < 2} onClick={generate}>
          {league.format === 'knockout' ? 'Izvuci ždrijeb' : 'Generiraj raspored'} ({sel.size} ekipa)
        </button>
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
  const label = {
    unscheduled: ['Bez termina', 'warn'], overdue: ['Termin prošao, nema rezultata', 'danger'],
    venue_inactive: ['Teren je deaktiviran', 'danger'],
    needs_winner: ['Neriješeno – upišite jedanaesterce', 'danger'],
  } as const;
  return (
    <div className="card table-wrap"><table><tbody>
      {q.data.map(({ issue, match }) => (
        <tr key={match.id}>
          <td>{match.label ?? `${match.round}. kolo`}</td>
          <td><strong>{sideName(match, 'home')}</strong> – <strong>{sideName(match, 'away')}</strong></td>
          <td className="muted">{fmtDateTime(match.starts_at)}</td>
          <td><span className={`badge ${label[issue][1]}`}>{label[issue][0]}</span></td>
        </tr>
      ))}
    </tbody></table></div>
  );
}

/**
 * Ždrijeb eliminacije: kola od prvog prema finalu, utakmica za 3. mjesto i prvak.
 * Ekipa koja se još ne zna prikazuje se onim odakle stiže (pobjednik ranije utakmice
 * ili mjesto s tablice ligaške faze).
 */
function BracketTab({ league, org }: { league: League; org: boolean }) {
  const q = useLoad(() => get<BracketView>(`/leagues/${league.id}/bracket`), [league.id], 15000);
  const [pens, setPens] = useState<BracketMatch | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function seed() {
    setMsg(null);
    try {
      const r = await post<{ filled: number }>(`/leagues/${league.id}/seed-knockout`);
      setMsg({ ok: true, text: r.filled ? `Eliminacija je popunjena (${r.filled} utakmica).` : 'Nema što popuniti.' });
      q.reload();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }

  if (q.loading) return <Loading />;
  if (!q.data) return <ErrorBox msg={q.error} />;
  const b = q.data;
  if (!b.rounds.length) {
    return <Empty>Ždrijeb još nije izvučen. Dodajte ekipe i generirajte raspored (kartica „Ekipe").</Empty>;
  }
  const pending = b.rounds.some((r) => r.matches.some((m) => m.homeSeed !== null && !m.homeTeamId));

  return (
    <div className="stack">
      {b.champion && (
        <div className="card row" style={{ gap: '.6rem', alignItems: 'center' }}>
          <Icon name="trophy" size={28} />
          <div>
            <div className="small muted">Pobjednik turnira</div>
            <div className="stat" style={{ fontSize: '1.4rem' }}>{b.champion.name}</div>
            {b.thirdPlaceTeam && <div className="small muted">3. mjesto: {b.thirdPlaceTeam.name}</div>}
          </div>
        </div>
      )}
      {league.format === 'hybrid' && pending && (
        <div className="alert info">
          <Icon name="bracket" /> Parovi eliminacije se popune iz tablice kad ligaška faza završi
          {(league.league_open ?? 0) > 0 ? ` (preostalo ${league.league_open} utakmica).` : '.'}
          {org && <> <button className="sm" onClick={seed}>Popuni sada</button></>}
        </div>
      )}
      {msg && <div className={`alert ${msg.ok ? 'info' : 'error'}`}>{msg.text}</div>}
      <ErrorBox msg={q.error} />
      <div className="bracket">
        {b.rounds.map((r) => (
          <div key={r.bracketRound} className="bracket-round">
            <h3 className="small muted">{r.label}</h3>
            {r.matches.map((m) => <BracketCell key={m.id} m={m} org={org} onPens={setPens} />)}
          </div>
        ))}
      </div>
      {b.thirdPlace && (
        <div className="card stack">
          <h3>Za 3. mjesto</h3>
          <BracketCell m={b.thirdPlace} org={org} onPens={setPens} />
        </div>
      )}
      {pens && <PenaltiesModal m={pens} onClose={() => setPens(null)} onSaved={() => { setPens(null); q.reload(); }} />}
    </div>
  );
}

/** Jedna utakmica u ždrijebu. */
function BracketCell({ m, org, onPens }: { m: BracketMatch; org: boolean; onPens: (m: BracketMatch) => void }) {
  const side = (which: 'home' | 'away') => {
    const name = which === 'home' ? m.homeName : m.awayName;
    const seed = which === 'home' ? m.homeSeed : m.awaySeed;
    const role = which === 'home' ? m.homeSourceRole : m.awaySourceRole;
    if (name) return name;
    if (seed) return `${seed}. s tablice`;
    return role === 'loser' ? 'gubitnik ranije utakmice' : 'pobjednik ranije utakmice';
  };
  const won = (which: 'home' | 'away') => m.winnerTeamId && m.winnerTeamId === (which === 'home' ? m.homeTeamId : m.awayTeamId);
  const row = (which: 'home' | 'away', score: number | null, p: number | null) => (
    <div className="row between" style={{ fontWeight: won(which) ? 700 : 400 }}>
      <span className={m[`${which}Name`] ? '' : 'muted'}>{side(which)}</span>
      <span className="num">{score ?? '–'}{p !== null && <span className="small muted"> ({p})</span>}</span>
    </div>
  );
  return (
    <div className={`bracket-match${m.needsWinner ? ' needs-winner' : ''}`}>
      {row('home', m.homeScore, m.homePens)}
      {row('away', m.awayScore, m.awayPens)}
      <div className="row between small muted">
        <span>{m.startsAt ? fmtDateTime(m.startsAt) : 'bez termina'}{m.venueName ? ` · ${m.venueName}` : ''}</span>
        <StatusBadge status={m.status} />
      </div>
      {m.needsWinner && (
        <div className="small">
          <Icon name="alert" size={14} /> Neriješeno – odlučuju jedanaesterci.
          {org && <> <button className="sm" onClick={() => onPens(m)}>Upiši</button></>}
        </div>
      )}
    </div>
  );
}

/** Jedanaesterci: bez njih neriješena utakmica eliminacije nema pobjednika. */
function PenaltiesModal({ m, onClose, onSaved }: { m: BracketMatch; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ homePens: m.homePens ?? 0, awayPens: m.awayPens ?? 0 });
  const [error, setError] = useState('');
  async function save(e: FormEvent) {
    e.preventDefault(); setError('');
    try { await put(`/matches/${m.id}/penalties`, f); onSaved(); }
    catch (err) { setError((err as Error).message); }
  }
  return (
    <Modal title={`Jedanaesterci: ${m.homeName} – ${m.awayName}`} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <div className="form-grid">
          <label>{m.homeName}<input type="number" min={0} max={50} value={f.homePens}
            onChange={(e) => setF({ ...f, homePens: +e.target.value })} /></label>
          <label>{m.awayName}<input type="number" min={0} max={50} value={f.awayPens}
            onChange={(e) => setF({ ...f, awayPens: +e.target.value })} /></label>
        </div>
        <p className="small muted">Pobjednik odmah prelazi u sljedeće kolo.</p>
        <ErrorBox msg={error} />
        <div className="row">
          <button className="primary" disabled={f.homePens === f.awayPens}>Spremi</button>
          <button type="button" onClick={onClose}>Odustani</button>
        </div>
      </form>
    </Modal>
  );
}

/** Način igranja turnira. Mijenja se samo dok raspored nije generiran. */
function TournamentCard({ league, onChange }: { league: League; onChange: () => void }) {
  const [f, setF] = useState({
    format: league.format, rounds: league.rounds, thirdPlace: league.third_place,
    leagueMatches: league.league_matches ?? 3, knockoutTeams: league.knockout_teams ?? 4,
  });
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const locked = (league.match_count ?? 0) > 0;
  const hybrid = f.format === 'hybrid';

  async function save(e: FormEvent) {
    e.preventDefault(); setError(''); setMsg('');
    try {
      await put(`/leagues/${league.id}/tournament`, {
        ...f, leagueMatches: hybrid ? f.leagueMatches : null, knockoutTeams: hybrid ? f.knockoutTeams : null,
      });
      setMsg('Način igranja je spremljen.'); onChange();
    } catch (err) { setError((err as Error).message); }
  }
  return (
    <form className="card stack" onSubmit={save}>
      <h3><Icon name="bracket" /> Način igranja</h3>
      <p className="muted small">{FORMAT_HINT[f.format]}</p>
      <div className="form-grid">
        <label>Format
          <select value={f.format} disabled={locked} onChange={(e) => setF({ ...f, format: e.target.value as LeagueFormat })}>
            {(['league', 'knockout', 'hybrid'] as LeagueFormat[]).map((x) => <option key={x} value={x}>{FORMAT_LABEL[x]}</option>)}
          </select>
        </label>
        {f.format !== 'knockout' && (
          <label>Sustav ligaškog dijela
            <select value={f.rounds} disabled={locked} onChange={(e) => setF({ ...f, rounds: +e.target.value as 1 | 2 })}>
              <option value={1}>Jednokružni</option><option value={2}>Dvokružni</option>
            </select>
          </label>
        )}
        {f.format !== 'league' && (
          <label className="check" style={{ alignSelf: 'center' }}>
            <input type="checkbox" checked={f.thirdPlace} disabled={locked}
              onChange={(e) => setF({ ...f, thirdPlace: e.target.checked })} />
            <span>Igra se za 3. mjesto</span>
          </label>
        )}
        {hybrid && (
          <>
            <label>Utakmica po ekipi u ligaškoj fazi
              <input type="number" min={1} max={30} value={f.leagueMatches} disabled={locked}
                onChange={(e) => setF({ ...f, leagueMatches: +e.target.value })} />
            </label>
            <label>Koliko ekipa ide u eliminaciju
              <input type="number" min={2} max={64} value={f.knockoutTeams} disabled={locked}
                onChange={(e) => setF({ ...f, knockoutTeams: +e.target.value })} />
            </label>
          </>
        )}
        <button className="primary" disabled={locked}>Spremi način igranja</button>
      </div>
      {locked && <p className="small muted">Raspored je već generiran – poništite ga ako želite promijeniti način igranja.</p>}
      {msg && <div className="alert info">{msg}</div>}
      <ErrorBox msg={error} />
    </form>
  );
}

/** Preglednost turnira: javno, privatno ili preko poveznice. */
function VisibilityCard({ league, onChange }: { league: League; onChange: () => void }) {
  const [visibility, setVisibility] = useState<Visibility>(league.visibility);
  const [token, setToken] = useState(league.share_token ?? '');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const shareUrl = `${location.origin}/lige/${league.id}?token=${token}`;

  async function save(next: Visibility, rotateToken = false) {
    setError(''); setMsg('');
    try {
      const r = await put<League>(`/leagues/${league.id}/visibility`, { visibility: next, rotateToken });
      setVisibility(r.visibility); setToken(r.share_token ?? '');
      setMsg(rotateToken ? 'Nova poveznica je izdana – stara više ne vrijedi.' : 'Preglednost je spremljena.');
      onChange();
    } catch (err) { setError((err as Error).message); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(shareUrl); setMsg('Poveznica je kopirana.'); }
    catch { setMsg('Kopirajte poveznicu ručno iz polja.'); }
  }
  return (
    <div className="card stack">
      <h3><Icon name={visibility === 'public' ? 'eye' : visibility === 'link' ? 'link' : 'lock'} /> Preglednost turnira</h3>
      <div className="row" role="radiogroup">
        {(['public', 'private', 'link'] as Visibility[]).map((x) => (
          <label key={x} className="row" style={{ color: 'var(--text)', fontSize: '1rem' }}>
            <input type="radio" name="visibility" style={{ width: 'auto' }} checked={visibility === x}
              onChange={() => save(x)} />{VISIBILITY_LABEL[x]}
          </label>
        ))}
      </div>
      <p className="small muted">{VISIBILITY_HINT[visibility]}</p>
      {visibility === 'link' && token && (
        <div className="stack">
          <label>Poveznica za dijeljenje<input readOnly value={shareUrl} onFocus={(e) => e.currentTarget.select()} /></label>
          <div className="row">
            <button type="button" onClick={copy}><Icon name="link" size={16} /> Kopiraj poveznicu</button>
            <button type="button" onClick={() => save('link', true)}>Izdaj novu poveznicu</button>
          </div>
          <p className="small muted">Tko otvori poveznicu, vidi turnir i bez poziva. Nova poveznica gasi staru.</p>
        </div>
      )}
      {msg && <div className="alert info">{msg}</div>}
      <ErrorBox msg={error} />
    </div>
  );
}

/** Nova ekipa izravno u turniru – vlasnik turnira ne ovisi o organizatoru sustava. */
function NewTeamCard({ league, onChange, locked }: { league: League; onChange: () => void; locked: boolean }) {
  const [name, setName] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  async function add(e: FormEvent) {
    e.preventDefault(); setError(''); setMsg('');
    try {
      await post(`/leagues/${league.id}/teams`, { name: name.trim() });
      setMsg(`Ekipa „${name.trim()}" je dodana u turnir.`); setName(''); onChange();
    } catch (err) { setError((err as Error).message); }
  }
  return (
    <form className="card stack" onSubmit={add}>
      <h3><Icon name="users" /> Nova ekipa u turniru</h3>
      <div className="form-grid">
        <label>Naziv ekipe<input value={name} minLength={2} maxLength={80} required disabled={locked}
          placeholder="npr. Kvart A" onChange={(e) => setName(e.target.value)} /></label>
        <button className="primary" disabled={locked || name.trim().length < 2}>Dodaj ekipu</button>
      </div>
      <p className="small muted">Ekipa se odmah dodaje u ovaj turnir. Kapetana joj može postaviti organizator sustava.</p>
      {msg && <div className="alert info">{msg}</div>}
      <ErrorBox msg={error} />
    </form>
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
                <label>Iznos po ekipi<MoneyInput value={f.feeAmount} currency={f.feeCurrency}
                  onChange={(v) => setF({ ...f, feeAmount: v })} placeholder="0" /></label>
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
      <td className="num"><MoneyInput value={paid} style={{ width: 100 }} placeholder="0"
        onChange={setPaid} aria-label={`Uplaćeno – ${team.name}`} /></td>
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
