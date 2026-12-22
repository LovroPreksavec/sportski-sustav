import type { PoolClient } from 'pg';
import { HttpError } from './errors.js';
import { toRange, parseRange } from './range.js';
import { zonedToUtc } from './tz.js';

export interface SlotInput {
  matchId: string;
  venueId: string;
  startsAt: Date;
  endsAt: Date;
  refereeId?: string | null;
  actorId: string;
}

/**
 * Postavlja termin utakmice atomarno: utakmica + rezervacija terena + zauzeće ekipa.
 * Sva tri koraka štite EXCLUDE constraint-i u bazi pa je dupli booking nemoguć
 * čak i kad dva organizatora istovremeno zauzimaju isti teren.
 * MORA se pozvati unutar transakcije (tx()).
 */
export async function scheduleMatch(c: PoolClient, s: SlotInput): Promise<void> {
  const { rows } = await c.query<{ home_team_id: string | null; away_team_id: string | null; status: string }>(
    'SELECT home_team_id, away_team_id, status FROM matches WHERE id = $1 FOR UPDATE', [s.matchId]);
  const m = rows[0];
  if (!m) throw new HttpError(404, 'Utakmica ne postoji.');
  if (m.status === 'finished') throw new HttpError(409, 'Utakmica je već odigrana.');
  if (!(s.endsAt > s.startsAt)) throw new HttpError(400, 'Kraj termina mora biti nakon početka.');

  const venue = await c.query('SELECT 1 FROM venues WHERE id = $1 AND active', [s.venueId]);
  if (!venue.rowCount) throw new HttpError(400, 'Teren ne postoji ili nije aktivan.');

  const during = toRange(s.startsAt, s.endsAt);

  // Prvo oslobodi stari termin ove utakmice (ako je premještena).
  await c.query('DELETE FROM bookings WHERE match_id = $1', [s.matchId]);
  await c.query('DELETE FROM team_slots WHERE match_id = $1', [s.matchId]);

  await c.query(
    `UPDATE matches SET venue_id = $2, starts_at = $3, ends_at = $4, referee_id = $5 WHERE id = $1`,
    [s.matchId, s.venueId, s.startsAt, s.endsAt, s.refereeId ?? null]);
  // U eliminaciji se ekipa zna tek kad prethodna utakmica završi – zauzima se samo poznata.
  for (const teamId of [m.home_team_id, m.away_team_id].filter((id): id is string => !!id)) {
    await c.query('INSERT INTO team_slots(match_id, team_id, during) VALUES ($1,$2,$3::tstzrange)',
      [s.matchId, teamId, during]);
  }
  await c.query(
    `INSERT INTO bookings(venue_id, user_id, match_id, title, during)
     VALUES ($1, $2, $3, 'Utakmica', $4::tstzrange)`,
    [s.venueId, s.actorId, s.matchId, during]);
}

export interface Conflict { kind: 'venue' | 'team' | 'referee'; message: string; with?: string }

/** Pregled mogućih konflikata PRIJE spremanja (za UI). Konačnu zaštitu daje baza. */
export async function findConflicts(
  c: Pick<PoolClient, 'query'>,
  p: { venueId: string; start: Date; end: Date; teamIds?: string[]; refereeId?: string | null; excludeMatchId?: string },
): Promise<Conflict[]> {
  const during = toRange(p.start, p.end);
  const out: Conflict[] = [];
  const venue = await c.query<{ title: string }>(
    `SELECT title FROM bookings WHERE venue_id = $1 AND status = 'confirmed' AND during && $2::tstzrange
       AND ($3::uuid IS NULL OR match_id IS DISTINCT FROM $3)`, [p.venueId, during, p.excludeMatchId ?? null]);
  for (const r of venue.rows) out.push({ kind: 'venue', message: 'Teren je zauzet u tom terminu.', with: r.title });
  if (p.teamIds?.length) {
    const t = await c.query<{ name: string }>(
      `SELECT t.name FROM team_slots s JOIN teams t ON t.id = s.team_id
        WHERE s.team_id = ANY($1) AND s.during && $2::tstzrange AND ($3::uuid IS NULL OR s.match_id <> $3)`,
      [p.teamIds, during, p.excludeMatchId ?? null]);
    for (const r of t.rows) out.push({ kind: 'team', message: `Ekipa ${r.name} već igra u tom terminu.`, with: r.name });
  }
  if (p.refereeId) {
    const r = await c.query<{ name: string }>(
      `SELECT u.name FROM matches m JOIN users u ON u.id = m.referee_id
        WHERE m.referee_id = $1 AND tstzrange(m.starts_at, m.ends_at) && $2::tstzrange AND ($3::uuid IS NULL OR m.id <> $3)`,
      [p.refereeId, during, p.excludeMatchId ?? null]);
    for (const x of r.rows) out.push({ kind: 'referee', message: `Sudac ${x.name} već sudi u tom terminu.`, with: x.name });
  }
  return out;
}

export interface AutoScheduleOpts {
  venueIds: string[];
  startDate: string;          // YYYY-MM-DD (lokalni datum)
  dailyStart: string;         // HH:MM
  dailyEnd: string;           // HH:MM
  weekdays: number[];         // 0 = nedjelja ... 6 = subota
  slotMinutes: number;
  gapMinutes: number;
  timeZone: string;
  maxDays: number;
  actorId: string;
}

interface Busy { start: number; end: number }
const overlaps = (list: Busy[] | undefined, s: number, e: number) => !!list?.some((b) => b.start < e && s < b.end);

/**
 * Automatski raspoređuje sve neraspoređene utakmice lige u slobodne termine.
 * Preskače ono što je zauzeto (pre-check u memoriji), a svaki pokušaj ide u SAVEPOINT
 * pa konflikt koji uhvati baza ne ruši cijelu operaciju.
 */
export async function autoSchedule(c: PoolClient, leagueId: string, o: AutoScheduleOpts) {
  // Utakmice eliminacije kojima se ekipe još ne znaju ne idu u raspored – nema koga zauzeti.
  const matches = (await c.query<{ id: string; home_team_id: string; away_team_id: string }>(
    `SELECT id, home_team_id, away_team_id FROM matches
      WHERE league_id = $1 AND starts_at IS NULL AND status = 'scheduled'
        AND home_team_id IS NOT NULL AND away_team_id IS NOT NULL
      ORDER BY round, id`, [leagueId])).rows;
  if (!matches.length) return { scheduled: 0, unscheduled: 0, matchIds: [] as string[] };

  const venueBusy = new Map<string, Busy[]>();
  const teamBusy = new Map<string, Busy[]>();
  const horizonStart = new Date(`${o.startDate}T00:00:00Z`);
  const horizonEnd = new Date(horizonStart.getTime() + (o.maxDays + 2) * 86400000);
  const range = toRange(horizonStart, horizonEnd);

  for (const r of (await c.query<{ venue_id: string; during: string }>(
    `SELECT venue_id, during::text FROM bookings WHERE status='confirmed' AND venue_id = ANY($1) AND during && $2::tstzrange`,
    [o.venueIds, range])).rows) {
    const d = parseRange(r.during);
    (venueBusy.get(r.venue_id) ?? venueBusy.set(r.venue_id, []).get(r.venue_id)!).push({ start: +new Date(d.start), end: +new Date(d.end) });
  }
  for (const r of (await c.query<{ team_id: string; during: string }>(
    `SELECT team_id, during::text FROM team_slots WHERE during && $1::tstzrange`, [range])).rows) {
    const d = parseRange(r.during);
    (teamBusy.get(r.team_id) ?? teamBusy.set(r.team_id, []).get(r.team_id)!).push({ start: +new Date(d.start), end: +new Date(d.end) });
  }

  // Generiraj kandidat-termine kronološki.
  const [dsH, dsM] = o.dailyStart.split(':').map(Number);
  const [deH, deM] = o.dailyEnd.split(':').map(Number);
  const [y0, m0, d0] = o.startDate.split('-').map(Number);
  const slots: { start: Date; end: Date }[] = [];
  for (let i = 0; i < o.maxDays; i++) {
    const day = new Date(Date.UTC(y0, m0 - 1, d0 + i));
    if (!o.weekdays.includes(day.getUTCDay())) continue;
    const dayStart = zonedToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), dsH, dsM, o.timeZone);
    const dayEnd = zonedToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), deH, deM, o.timeZone);
    for (let t = +dayStart; t + o.slotMinutes * 60000 <= +dayEnd; t += (o.slotMinutes + o.gapMinutes) * 60000) {
      slots.push({ start: new Date(t), end: new Date(t + o.slotMinutes * 60000) });
    }
  }

  let scheduled = 0;
  let sp = 0;
  const matchIds: string[] = [];
  for (const m of matches) {
    let placed = false;
    for (const slot of slots) {
      const s = +slot.start, e = +slot.end;
      if (slot.start < new Date()) continue;
      if (overlaps(teamBusy.get(m.home_team_id), s, e) || overlaps(teamBusy.get(m.away_team_id), s, e)) continue;
      for (const venueId of o.venueIds) {
        if (overlaps(venueBusy.get(venueId), s, e)) continue;
        const name = `sp_${sp++}`;
        await c.query(`SAVEPOINT ${name}`);
        try {
          await scheduleMatch(c, { matchId: m.id, venueId, startsAt: slot.start, endsAt: slot.end, actorId: o.actorId });
          await c.query(`RELEASE SAVEPOINT ${name}`);
          (venueBusy.get(venueId) ?? venueBusy.set(venueId, []).get(venueId)!).push({ start: s, end: e });
          for (const t of [m.home_team_id, m.away_team_id]) (teamBusy.get(t) ?? teamBusy.set(t, []).get(t)!).push({ start: s, end: e });
          scheduled++; placed = true; matchIds.push(m.id);
          break;
        } catch (err) {
          await c.query(`ROLLBACK TO SAVEPOINT ${name}`);
          if ((err as { code?: string }).code !== '23P01') throw err; // samo konflikt preskačemo
        }
      }
      if (placed) break;
    }
  }
  return { scheduled, unscheduled: matches.length - scheduled, matchIds };
}
