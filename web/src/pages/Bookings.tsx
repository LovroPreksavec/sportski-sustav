import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { del, get, post, type Booking, type Venue } from '../api';
import { useAuth } from '../auth';
import { usePrefs } from '../prefs';
import { ErrorBox, Loading } from '../components/ui';
import { fromLocalInput, fmtTime, isoDay, toLocalInput, useLoad } from '../util';
import { Icon } from '../components/Icon';

const HOUR_PX = 44;
const LAST_VENUE = 'last-venue';

function monday(d: Date) {
  const x = new Date(d); x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

export default function Bookings() {
  const { user } = useAuth();
  const venues = useLoad(() => get<Venue[]>('/venues'), []);
  const { calFrom: H0, calTo: H1, bookingMinutes, rememberVenue } = usePrefs();
  const [venueId, setVenueId] = useState(() => (rememberVenue && localStorage.getItem(LAST_VENUE)) || '');
  const [weekStart, setWeekStart] = useState(() => monday(new Date()));
  const active = venues.data?.filter((v) => v.active) ?? [];
  const vid = (active.find((v) => v.id === venueId) ?? active[0])?.id ?? '';   // zapamćeni teren možda više ne postoji
  const weekEnd = useMemo(() => new Date(+weekStart + 7 * 86400000), [weekStart]);

  const list = useLoad(
    () => vid ? get<Booking[]>(`/bookings?venueId=${vid}&from=${weekStart.toISOString()}&to=${weekEnd.toISOString()}`) : Promise.resolve([]),
    [vid, weekStart, weekEnd], 20000);

  const [form, setForm] = useState({ start: toLocalInput(new Date(Date.now() + 86400000).toISOString().slice(0, 13) + ':00:00Z'), minutes: bookingMinutes, title: '' });
  const [msg, setMsg] = useState<{ type: 'error' | 'info'; text: string } | null>(null);

  async function book(e: FormEvent) {
    e.preventDefault(); setMsg(null);
    const start = new Date(fromLocalInput(form.start));
    const end = new Date(+start + form.minutes * 60000);
    try {
      await post('/bookings', { venueId: vid, startsAt: start.toISOString(), endsAt: end.toISOString(), title: form.title || undefined });
      setMsg({ type: 'info', text: 'Rezervirano!' });
      list.reload();
    } catch (err) { setMsg({ type: 'error', text: (err as Error).message }); }
  }
  async function cancel(b: Booking) {
    if (!confirm(`Otkazati "${b.title}"?`)) return;
    try { await del(`/bookings/${b.id}`); list.reload(); } catch (err) { setMsg({ type: 'error', text: (err as Error).message }); }
  }

  const days = Array.from({ length: 7 }, (_, i) => new Date(+weekStart + i * 86400000));
  // Termini izvan sati odabranih u Postavkama ne smiju nestati bez traga.
  const hidden = (list.data ?? []).filter((b) => !days.some((d) =>
    +new Date(b.start) < +d + H1 * 3600000 && +new Date(b.end) > +d + H0 * 3600000)).length;
  const canCancel = (b: Booking) => !b.matchId && (user?.role === 'organizer' || b.userId === user?.id);
  const canBook = user?.role === 'organizer' || user?.role === 'captain';   // obični korisnik i sudac samo gledaju raspored

  if (venues.loading) return <Loading />;
  return (
    <div className="stack">
      <div className="row between"><h1>Termini i rezervacije</h1></div>
      <ErrorBox msg={venues.error || list.error} />

      <div className="card row">
        <label className="grow" style={{ minWidth: 200 }}>Teren / dvorana
          <select value={vid} onChange={(e) => { setVenueId(e.target.value); localStorage.setItem(LAST_VENUE, e.target.value); }}>
            {active.map((v) => <option key={v.id} value={v.id}>{v.name} ({v.kind})</option>)}
          </select>
        </label>
        <div className="row" style={{ alignSelf: 'end' }}>
          <button onClick={() => setWeekStart(new Date(+weekStart - 7 * 86400000))} aria-label="Prethodni tjedan">‹</button>
          <strong>{weekStart.toLocaleDateString('hr-HR', { day: 'numeric', month: 'short' })} – {new Date(+weekEnd - 1).toLocaleDateString('hr-HR', { day: 'numeric', month: 'short' })}</strong>
          <button onClick={() => setWeekStart(new Date(+weekStart + 7 * 86400000))} aria-label="Sljedeći tjedan">›</button>
          <button onClick={() => setWeekStart(monday(new Date()))}>Danas</button>
        </div>
      </div>

      {!canBook && (
        <p className="muted">Raspored je ovdje samo za pregled. Termine rezervira kapetan ekipe ili organizator.</p>
      )}
      {canBook && (
        <form className="card" onSubmit={book}>
          <h2>Nova rezervacija</h2>
          <div className="form-grid">
            <label>Početak<input type="datetime-local" step={900} value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} required /></label>
            <label>Trajanje
              <select value={form.minutes} onChange={(e) => setForm({ ...form, minutes: +e.target.value })}>
                {[30, 45, 60, 90, 120, 180].map((m) => <option key={m} value={m}>{m} min</option>)}
              </select>
            </label>
            <label>Naziv (neobavezno)<input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Trening, prijateljska…" maxLength={120} /></label>
            <button className="primary" disabled={!vid}>Rezerviraj</button>
          </div>
          {msg && <div className={`alert ${msg.type}`} style={{ marginTop: '.75rem' }} role="status">{msg.text}</div>}
        </form>
      )}

      <div className="cal" role="grid" aria-label="Tjedni raspored">
        <div><div className="cal-head">&nbsp;</div>
          <div className="cal-hours">{Array.from({ length: H1 - H0 }, (_, i) => <div key={i}>{H0 + i}:00</div>)}</div>
        </div>
        {days.map((d) => {
          const dayStart = +d + H0 * 3600000, dayEnd = +d + H1 * 3600000;
          const events = (list.data ?? []).filter((b) => +new Date(b.start) < dayEnd && +new Date(b.end) > dayStart);
          const today = isoDay(d) === isoDay(new Date());
          return (
            <div key={+d}>
              <div className={`cal-head ${today ? 'today' : ''}`}>{d.toLocaleDateString('hr-HR', { weekday: 'short', day: 'numeric', month: 'numeric' })}</div>
              <div className="cal-col" style={{ height: (H1 - H0) * HOUR_PX }}>
                {events.map((b) => {
                  const s = Math.max(+new Date(b.start), dayStart), e = Math.min(+new Date(b.end), dayEnd);
                  return (
                    <div key={b.id} className={`cal-ev ${b.matchId ? 'match' : ''}`} title={`${b.title} ${fmtTime(b.start)}–${fmtTime(b.end)}`}
                      style={{ top: ((s - dayStart) / 3600000) * HOUR_PX, height: Math.max(((e - s) / 3600000) * HOUR_PX - 2, 20) }}>
                      <strong>{fmtTime(b.start)}</strong> {b.title} {b.checkedIn && <Icon name="check" size={14} aria-label="Prijavljeno QR kodom" role="img" aria-hidden={false} />}
                      {canCancel(b) && <button className="link small" style={{ marginLeft: 4, color: 'var(--danger)' }} onClick={() => cancel(b)} aria-label="Otkaži"><Icon name="close" size={14} /></button>}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      {hidden > 0 && <p className="small" role="status"><Icon name="alert" size={14} /> Izvan prikazanih sati ({H0}–{H1} h) ima još termina: {hidden}. Raspon sati mijenjaš u <Link to="/postavke">Postavkama</Link>.</p>}
      <p className="small muted">Zeleno = utakmica lige · plavo = rezervacija · <Icon name="check" size={14} /> = ekipa se prijavila QR kodom.</p>
    </div>
  );
}
