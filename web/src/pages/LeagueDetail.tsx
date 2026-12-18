import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ApiError, del, get, post, put, type League, type Match, type Standing, type Team, type Venue } from '../api';
import { useAuth } from '../auth';
import { Empty, ErrorBox, Loading, Modal, StatusBadge } from '../components/ui';
import { fmtDateTime, fromLocalInput, toLocalInput, useLoad } from '../util';
import { Icon } from '../components/Icon';

type Tab = 'tablica' | 'utakmice' | 'ekipe' | 'raspored' | 'problemi';
interface Issue { issue: 'unscheduled' | 'overdue' | 'venue_inactive'; match: Match }
interface Conflict { kind: string; message: string }
interface Ref { id: string; name: string }

export default function LeagueDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const nav = useNavigate();
  const org = user?.role === 'organizer';
  const [tab, setTab] = useState<Tab>('tablica');
  const league = useLoad(() => get<League>(`/leagues/${id}`), [id]);
  if (league.loading) return <Loading />;
  if (!league.data) return <ErrorBox msg={league.error || 'Liga ne postoji.'} />;
  const l = league.data;

  const tabs: [Tab, string][] = [['tablica', 'Tablica'], ['utakmice', 'Utakmice'],
    ...(org ? [['ekipe', 'Ekipe'], ['raspored', 'Raspored'], ['problemi', 'Konflikti']] as [Tab, string][] : [])];

  async function remove() {
    if (!confirm(`Obrisati ligu "${l.name}" i sve njezine utakmice?`)) return;
    await del(`/leagues/${l.id}`); nav('/lige');
  }

  return (
    <div className="stack">
      <div className="row between">
        <div><h1>{l.name}</h1><div className="muted">{l.sport} · bodovanje {l.points_win}-{l.points_draw}-{l.points_loss} · {l.rounds === 2 ? 'dvokružni' : 'jednokružni'} sustav</div></div>
        {org && <button className="danger" onClick={remove}>Obriši ligu</button>}
      </div>
      <div className="tabs" role="tablist">
        {tabs.map(([t, label]) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{label}</button>)}
      </div>
      {tab === 'tablica' && <StandingsTab id={l.id} />}
      {tab === 'utakmice' && <MatchesTab league={l} org={org} />}
      {tab === 'ekipe' && <TeamsTab league={l} onChange={league.reload} />}
      {tab === 'raspored' && <ScheduleTab league={l} onChange={league.reload} />}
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
  const m = useLoad(() => get<Match[]>(`/leagues/${league.id}/matches`), [league.id], 10000);
  const [edit, setEdit] = useState<Match | null>(null);
  if (m.loading) return <Loading />;
  if (!m.data?.length) return <Empty>Raspored još nije generiran.</Empty>;
  const rounds = [...new Set(m.data.map((x) => x.round))];
  return (
    <div className="stack">
      <ErrorBox msg={m.error} />
      {rounds.map((r) => (
        <div className="card" key={r}>
          <h3>{r}. kolo</h3>
          <div className="table-wrap"><table><tbody>
            {m.data!.filter((x) => x.round === r).map((x) => (
              <tr key={x.id}>
                <td className="muted">{fmtDateTime(x.starts_at)}</td>
                <td><strong>{x.home_name}</strong> – <strong>{x.away_name}</strong></td>
                <td className="num">{x.home_score !== null ? `${x.home_score} : ${x.away_score}` : ''}</td>
                <td className="muted hide-sm">{x.venue_name ?? '—'}</td>
                <td className="muted hide-sm">{x.referee_name ?? 'bez suca'}</td>
                <td><StatusBadge status={x.status} /></td>
                {org && <td><button className="sm" onClick={() => setEdit(x)} disabled={x.status === 'finished'}>Termin</button></td>}
              </tr>
            ))}
          </tbody></table></div>
        </div>
      ))}
      {edit && <SlotModal match={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); m.reload(); }} />}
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
    <div className="card stack">
      <p className="muted">Odaberite ekipe u ligi, spremite, pa generirajte parove (round-robin).</p>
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
