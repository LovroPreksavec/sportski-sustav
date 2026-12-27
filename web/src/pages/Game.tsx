import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { get, post, type Game as GameT, type Person } from '../api';
import { ErrorBox, Loading } from '../components/ui';
import { Icon } from '../components/Icon';
import { mapLinks } from '../maps';
import { fmtDateTime, useLoad } from '../util';
import { GameForm } from './Games';
import { RADII } from '../games';

const STATUS_LABEL = { accepted: 'dolazi', invited: 'pozvan', declined: 'ne dolazi' } as const;
const SOURCE_LABEL = { direct: 'po imenu', nearby: 'u okolici', link: 'poveznicom', self: 'javio se sam' } as const;

export default function Game() {
  const { id } = useParams();
  const [params] = useSearchParams();
  // Poveznica za dijeljenje nosi token: s njim se vidi i zatvorena utakmica.
  const token = params.get('token') ?? undefined;
  const q = token ? `?token=${encodeURIComponent(token)}` : '';
  const game = useLoad(() => get<GameT>(`/games/${id}${q}`), [id, q], 30_000);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);

  if (game.loading && !game.data) return <Loading />;
  if (!game.data) return <ErrorBox msg={game.error || 'Utakmica ne postoji ili ti nije dostupna.'} />;
  const g = game.data;
  const closed = g.status === 'cancelled' || g.ended;
  const maps = mapLinks(g.place);

  async function run(fn: () => Promise<unknown>, done?: string) {
    setBusy(true); setError(''); setMsg('');
    try { await fn(); if (done) setMsg(done); game.reload(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  const respond = (accept: boolean) => run(() => post(`/games/${g.id}/respond`, { accept, token }));
  const cancel = () => { if (confirm('Otkazati utakmicu? Svi pozvani dobivaju obavijest.')) void run(() => post(`/games/${g.id}/cancel`)); };

  return (
    <div className="stack">
      <div><Link to="/igre" className="small">← Sve utakmice</Link></div>
      <div className="row between">
        <div>
          <h1>{g.title}</h1>
          <div className="muted">{g.sport} · organizira {g.isOrganizer ? 'ti' : g.organizerName}</div>
        </div>
        {g.isOrganizer && !closed && (
          <div className="row">
            <button onClick={() => setEditing(true)}><Icon name="edit" size={16} /> Uredi</button>
            <button className="danger" onClick={cancel} disabled={busy}>Otkaži utakmicu</button>
          </div>
        )}
      </div>

      {g.status === 'cancelled' && <div className="alert error">Utakmica je otkazana.</div>}
      {g.status === 'open' && g.ended && <div className="alert info">Utakmica je odigrana.</div>}

      <div className="card stack" style={{ gap: '.5rem' }}>
        <div><Icon name="calendar" size={16} /> <strong>{fmtDateTime(g.startsAt)}</strong> · {g.durationMin} min</div>
        <div className="row between">
          <span><Icon name="pin" size={16} /> {g.place}{g.distanceKm !== null ? <span className="muted"> · ~{g.distanceKm} km od tebe</span> : null}</span>
          <span className="row" style={{ gap: '.4rem' }}>
            <a className="btn sm" href={maps.google} target="_blank" rel="noopener noreferrer">Google Maps</a>
            <a className="btn sm" href={maps.apple} target="_blank" rel="noopener noreferrer">Apple Karte</a>
          </span>
        </div>
        {g.note && <div className="small">{g.note}</div>}
        <div className="spots">Igrača: <strong>{g.accepted}/{g.playersNeeded}</strong>{g.spotsLeft > 0 ? ` · fali još ${g.spotsLeft}` : ' · sve je popunjeno'}</div>
        <div className="spots-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, Math.round((g.accepted / g.playersNeeded) * 100))}%` }} /></div>

        {!g.isOrganizer && !closed && (
          <div className="row">
            {g.myStatus === 'accepted'
              ? <><span className="badge ok">Dolaziš</span><button onClick={() => respond(false)} disabled={busy}>Ipak ne mogu</button></>
              : <>
                  <button className="primary" onClick={() => respond(true)} disabled={busy || g.spotsLeft === 0}>
                    <Icon name="check" size={16} /> {g.myStatus === 'invited' ? 'Dolazim' : 'Javi se – dolazim'}
                  </button>
                  {g.myStatus === 'invited' && <button onClick={() => respond(false)} disabled={busy}>Ne mogu</button>}
                </>}
          </div>
        )}
        <ErrorBox msg={error} />
        {msg && <div className="alert info">{msg}</div>}
      </div>

      {g.isOrganizer && !closed && <InvitePanel g={g} busy={busy} run={run} />}
      {g.shareUrl && !closed && <SharePanel g={g} />}

      <div className="card stack" style={{ gap: '.4rem' }}>
        <h2>{g.isOrganizer ? 'Pozvani i odgovori' : 'Dolaze'}</h2>
        {(g.players ?? []).length === 0 && <div className="small muted">{g.isOrganizer ? 'Još nikoga nisi pozvao.' : 'Još se nitko nije javio.'}</div>}
        {(g.players ?? []).map((p) => (
          <div key={p.id} className="row between">
            <span>{p.name}</span>
            <span className="small muted">
              <span className={`badge${p.status === 'accepted' ? ' ok' : p.status === 'declined' ? ' danger' : ''}`}>{STATUS_LABEL[p.status]}</span>
              {g.isOrganizer ? ` · ${SOURCE_LABEL[p.source]}` : ''}
            </span>
          </div>
        ))}
      </div>

      {editing && <GameForm game={g} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); game.reload(); }} />}
    </div>
  );
}

function InvitePanel({ g, busy, run }: { g: GameT; busy: boolean; run: (fn: () => Promise<unknown>, done?: string) => Promise<void> }) {
  const [q, setQ] = useState('');
  const [people, setPeople] = useState<Person[]>([]);
  const [radius, setRadius] = useState<number>(5);
  const invited = new Set((g.players ?? []).map((p) => p.id));

  // Pretraga s kratkom stankom, da se ne šalje zahtjev za svako slovo.
  const term = q.trim();
  useEffect(() => {
    if (term.length < 2) return;
    const t = setTimeout(() => {
      get<Person[]>(`/availability/people?q=${encodeURIComponent(term)}`).then(setPeople).catch(() => setPeople([]));
    }, 300);
    return () => clearTimeout(t);
  }, [term]);
  const shown = term.length >= 2 ? people : [];

  const invite = (p: Person) => run(async () => {
    const r = await post<{ invited: number }>(`/games/${g.id}/invite`, { userIds: [p.id] });
    if (!r.invited) throw new Error(`${p.name} je već pozvan.`);
  }, `Poziv je poslan: ${p.name}.`);
  const nearby = () => run(async () => {
    const r = await post<{ invited: number }>(`/games/${g.id}/invite-nearby`, { radiusKm: radius });
    if (!r.invited) throw new Error(`U krugu od ${radius} km trenutno nema novih dostupnih igrača.`);
    return r;
  }, `Poziv je poslan dostupnim igračima u krugu od ${radius} km.`);

  return (
    <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
      <div className="card stack" style={{ gap: '.5rem' }}>
        <h2>Pozovi po imenu</h2>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ime i prezime…" aria-label="Pretraži igrače po imenu" />
        <div className="small muted">Pronaći se mogu samo igrači koji su to dopustili.</div>
        <div className="people-results">
          {shown.map((p) => (
            <button key={p.id} className="sm" onClick={() => invite(p)} disabled={busy || invited.has(p.id)}>
              <span>{p.name}{p.available ? <span className="badge ok" style={{ marginLeft: '.4rem' }}>dostupan</span> : null}</span>
              <span>{invited.has(p.id) ? 'pozvan' : 'Pozovi'}</span>
            </button>
          ))}
          {term.length >= 2 && shown.length === 0 && <div className="small muted">Nema rezultata.</div>}
        </div>
      </div>
      <div className="card stack" style={{ gap: '.5rem' }}>
        <h2>Pozovi dostupne u okolici</h2>
        <div className="small muted">
          Poziv dobivaju igrači koji su se označili dostupnima, najbliži prvi (do 30 po slanju).
          {g.nearbySendsLeft !== null && ` Preostalo slanja: ${g.nearbySendsLeft}.`}
        </div>
        {!g.hasLocation ? <div className="alert info">Utakmica nema lokaciju. Uredi je i odaberi „Igra se ovdje".</div> : (
          <div className="row">
            <select value={radius} onChange={(e) => setRadius(Number(e.target.value))} aria-label="Radijus">
              {RADII.map((r) => <option key={r} value={r}>u krugu od {r} km</option>)}
            </select>
            <button className="primary" onClick={nearby} disabled={busy || g.nearbySendsLeft === 0}>Pošalji poziv</button>
          </div>
        )}
      </div>
    </div>
  );
}

function SharePanel({ g }: { g: GameT }) {
  const [copied, setCopied] = useState(false);
  const url = g.shareUrl!;
  const text = `${g.title}: ${fmtDateTime(g.startsAt)}, ${g.place}. Fali još ${g.spotsLeft} – javi se: ${url}`;
  async function copy() {
    await navigator.clipboard.writeText(url);
    setCopied(true); setTimeout(() => setCopied(false), 2000);
  }
  return (
    <div className="card stack" style={{ gap: '.5rem' }}>
      <h2><Icon name="share" size={18} /> Pošalji poveznicu</h2>
      <div className="small muted">Za prijatelje izvan aplikacije: otvore poveznicu, prijave se i jave se jednim klikom.</div>
      <div className="row">
        <input readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Poveznica na utakmicu" style={{ flex: 1 }} />
        <button onClick={copy}>{copied ? 'Kopirano' : 'Kopiraj'}</button>
        <a className="btn" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>
        <a className="btn" href={`sms:?&body=${encodeURIComponent(text)}`}>SMS</a>
      </div>
    </div>
  );
}
