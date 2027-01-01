import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { get, post, put, type Availability, type Game, type GameLists } from '../api';
import { Empty, ErrorBox, Loading, Modal } from '../components/ui';
import { Icon } from '../components/Icon';
import { getPrefs } from '../prefs';
import { fmtDateTime, fromLocalInput, toLocalInput, useLoad } from '../util';
import { RADII, locate } from '../games';

const HOURS = [1, 2, 3, 6, 12];

const until = (iso: string) => new Date(iso).toLocaleTimeString('hr-HR', { hour: '2-digit', minute: '2-digit' });

/** Kartica utakmice za popise. */
export function GameCard({ g }: { g: Game }) {
  const pct = Math.min(100, Math.round((g.accepted / g.playersNeeded) * 100));
  return (
    <Link to={`/igre/${g.id}`} className="card game-card" style={{ color: 'inherit', textDecoration: 'none' }}>
      <div className="row between">
        <h3>{g.title}</h3>
        {g.status === 'cancelled' ? <span className="badge danger">Otkazano</span>
          : g.myStatus === 'invited' ? <span className="badge kickoff">Pozvan si</span>
          : g.myStatus === 'accepted' ? <span className="badge ok">Dolaziš</span>
          : g.spotsLeft === 0 ? <span className="badge">Popunjeno</span> : null}
      </div>
      <div className="small"><Icon name="calendar" size={14} /> {fmtDateTime(g.startsAt)} · {g.durationMin} min</div>
      <div className="small"><Icon name="pin" size={14} /> {g.place}{g.distanceKm !== null ? ` · ~${g.distanceKm} km od tebe` : ''}</div>
      <div className="small muted">{g.sport} · organizira {g.isOrganizer ? 'ti' : g.organizerName}</div>
      <div className="spots small">Igrača: <strong>{g.accepted}/{g.playersNeeded}</strong>{g.spotsLeft > 0 ? ` · fali još ${g.spotsLeft}` : ''}</div>
      <div className="spots-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></div>
    </Link>
  );
}

function AvailabilityCard({ a, onChange }: { a: Availability; onChange: (a: Availability) => void }) {
  const [hours, setHours] = useState(() => getPrefs().availableHours);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const on = !!a.availableUntil;

  async function toggle() {
    setBusy(true); setError('');
    try {
      if (on) onChange(await put<Availability>('/availability', { available: false }));
      else onChange(await put<Availability>('/availability', { available: true, hours, ...(await locate()) }));
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  async function setInvitable(invitable: boolean) {
    try { onChange(await put<Availability>('/availability', { invitable })); }
    catch (e) { setError((e as Error).message); }
  }

  return (
    <div className={`card stack${on ? ' avail-on' : ''}`} style={{ gap: '.6rem' }}>
      <div className="row between">
        <div>
          <strong>{on ? `Dostupan si za igru do ${until(a.availableUntil!)}` : 'Nisi označen kao dostupan'}</strong>
          <div className="small muted">
            Dostupni igrači dobivaju pozive na utakmice u okolici i vide otvorene utakmice blizu sebe.
            Lokacija se sprema zaokružena na oko 1 km i nitko je ne vidi, samo približnu udaljenost.
          </div>
        </div>
        <div className="row">
          {!on && (
            <label className="small">Koliko dugo
              <select value={hours} onChange={(e) => setHours(Number(e.target.value))}>
                {HOURS.map((h) => <option key={h} value={h}>{h} h</option>)}
              </select>
            </label>
          )}
          <button className={on ? '' : 'primary'} onClick={toggle} disabled={busy}>
            <Icon name="locate" size={16} /> {busy ? 'Tražim lokaciju…' : on ? 'Više nisam dostupan' : 'Dostupan sam sada'}
          </button>
        </div>
      </div>
      <label className="check">
        <input type="checkbox" checked={a.invitable} onChange={(e) => setInvitable(e.target.checked)} />
        Mogu me pronaći po imenu i pozvati na utakmicu
      </label>
      <ErrorBox msg={error} />
    </div>
  );
}

/** Početni prijedlog: idući puni sat. */
const nextHour = () => { const d = new Date(); d.setHours(d.getHours() + 1, 0, 0, 0); return d.toISOString(); };

export function GameForm({ game, onClose, onSaved }: { game?: Game; onClose: () => void; onSaved: (g: Game) => void }) {
  const prefs = getPrefs();
  const sport = prefs.gameSport.trim() || 'nogomet';
  const [f, setF] = useState({
    title: game?.title ?? (sport === 'nogomet' ? 'Mali nogomet' : sport[0].toUpperCase() + sport.slice(1)), sport: game?.sport ?? sport,
    startsAt: toLocalInput(game?.startsAt ?? nextHour()), durationMin: game?.durationMin ?? prefs.gameMinutes,
    place: game?.place ?? '', playersNeeded: game?.playersNeeded ?? prefs.gamePlayers, note: game?.note ?? '',
    openNearby: game?.openNearby ?? true,
  });
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: typeof f[k] === 'number' ? Number(e.target.value) : e.target.value });

  async function useHere() {
    setError('');
    try { setHere(await locate()); } catch (e) { setError((e as Error).message); }
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    const body = { ...f, startsAt: fromLocalInput(f.startsAt), note: f.note || null, ...(here ?? {}) };
    try { onSaved(game ? await put<Game>(`/games/${game.id}`, body) : await post<Game>('/games', body)); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <Modal title={game ? 'Uredi utakmicu' : 'Nova utakmica'} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <label>Naziv<input value={f.title} onChange={set('title')} maxLength={80} required /></label>
        <div className="grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <label>Sport<input value={f.sport} onChange={set('sport')} maxLength={40} /></label>
          <label>Treba igrača<input type="number" min={1} max={30} value={f.playersNeeded} onChange={set('playersNeeded')} /></label>
          <label>Početak<input type="datetime-local" value={f.startsAt} onChange={set('startsAt')} required /></label>
          <label>Trajanje (min)<input type="number" min={15} max={300} step={15} value={f.durationMin} onChange={set('durationMin')} /></label>
        </div>
        <label>Gdje se igra<input value={f.place} onChange={set('place')} maxLength={200} placeholder="npr. igralište kod OŠ Jarun" required /></label>
        <div className="row">
          <button type="button" className="sm" onClick={useHere}><Icon name="locate" size={14} /> {here ? 'Lokacija postavljena' : 'Igra se ovdje (moja lokacija)'}</button>
          <span className="small muted">
            {here || game?.hasLocation ? 'Po lokaciji se zovu dostupni igrači u okolici.' : 'Bez lokacije se ne mogu zvati igrači u okolici.'}
          </span>
        </div>
        <label>Napomena (neobavezno)<textarea rows={2} value={f.note} onChange={set('note')} maxLength={500} placeholder="npr. ponesite tamne i svijetle majice" /></label>
        <label className="check">
          <input type="checkbox" checked={f.openNearby} onChange={(e) => setF({ ...f, openNearby: e.target.checked })} />
          Otvorena utakmica: dostupni igrači u okolici je vide i mogu se sami javiti
        </label>
        <ErrorBox msg={error} />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" onClick={onClose}>Odustani</button>
          <button className="primary" disabled={busy}>{game ? 'Spremi' : 'Napravi utakmicu'}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function Games() {
  const nav = useNavigate();
  const [radius, setRadius] = useState(() => getPrefs().gameRadius);
  const lists = useLoad(() => get<GameLists>(`/games?radius=${radius}`), [radius], 60_000);
  const avail = useLoad(() => get<Availability>('/availability'), []);
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [creating, setCreating] = useState(false);
  const a = availability ?? avail.data;

  if (lists.loading && !lists.data) return <Loading />;
  const d = lists.data ?? { mine: [], invited: [], nearby: [] };

  return (
    <div className="stack">
      <div className="row between">
        <div>
          <h1>Igraj</h1>
          <div className="muted">Utakmice izvan turnira: pozovi ekipu, poznate po imenu ili igrače koji su upravo dostupni u okolici.</div>
        </div>
        <button className="primary" onClick={() => setCreating(true)}><Icon name="plus" size={16} /> Nova utakmica</button>
      </div>
      <ErrorBox msg={lists.error} />
      {a && <AvailabilityCard a={a} onChange={(x) => { setAvailability(x); lists.reload(); }} />}

      {d.invited.length > 0 && (
        <section className="stack">
          <h2>Pozivi i utakmice na koje dolaziš</h2>
          <div className="grid">{d.invited.map((g) => <GameCard key={g.id} g={g} />)}</div>
        </section>
      )}

      <section className="stack">
        <h2>Moje utakmice</h2>
        {d.mine.length === 0 ? <Empty>Još nisi napravio nijednu utakmicu.</Empty>
          : <div className="grid">{d.mine.map((g) => <GameCard key={g.id} g={g} />)}</div>}
      </section>

      <section className="stack">
        <div className="row between">
          <h2>U okolici</h2>
          <label className="small">Radijus
            <select value={radius} onChange={(e) => setRadius(Number(e.target.value))}>
              {RADII.map((r) => <option key={r} value={r}>{r} km</option>)}
            </select>
          </label>
        </div>
        {!a?.availableUntil ? <Empty>Označi se kao dostupan da vidiš otvorene utakmice blizu sebe.</Empty>
          : d.nearby.length === 0 ? <Empty>Trenutno nema otvorenih utakmica u krugu od {radius} km.</Empty>
          : <div className="grid">{d.nearby.map((g) => <GameCard key={g.id} g={g} />)}</div>}
      </section>

      {creating && <GameForm onClose={() => setCreating(false)} onSaved={(g) => { setCreating(false); nav(`/igre/${g.id}`); }} />}
    </div>
  );
}
