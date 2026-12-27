import type { PoolClient } from 'pg';
import { HttpError } from './errors.js';
import { toRange } from './range.js';

/**
 * Stvarni početak i kraj utakmice.
 *
 * Kraj se ne zna unaprijed (nadoknada), pa se pri zakazivanju teren zauzme za uobičajeno trajanje,
 * a kad organizator ili sudac stisne "Završi utakmicu", zauzeće terena, ekipa i suca svede se na
 * stvarno trajanje: raniji kraj oslobađa teren, a kasniji ga produži – ako je teren poslije slobodan.
 */

/** Koliko utakmica smije trajati preko zakazanog kraja (nadoknada, produžeci, jedanaesterci). */
export const MAX_OVERTIME_MIN = 60;
/** Početak se smije upisati unaprijed najviše ovoliko (sat na uređaju ne mora biti točan). */
const FUTURE_TOLERANCE_MS = 5 * 60_000;

/** Oslobođeni dio termina – za obavijest onima koji prate taj teren. */
export interface FreedSlot { venueId: string; during: string }

/** Označava početak utakmice. Vrijeme se smije upisati i naknadno (npr. organizator je zaboravio stisnuti). */
export async function recordKickoff(c: PoolClient, matchId: string, at: Date) {
  if (at.getTime() > Date.now() + FUTURE_TOLERANCE_MS) {
    throw new HttpError(400, 'Početak utakmice ne može biti u budućnosti.', 'KICKOFF_IN_FUTURE');
  }
  const m = (await c.query(
    'SELECT status, home_team_id, away_team_id FROM matches WHERE id = $1 FOR UPDATE', [matchId])).rows[0];
  if (!m) throw new HttpError(404, 'Utakmica ne postoji.');
  if (m.status === 'finished') throw new HttpError(409, 'Utakmica je već završena.', 'MATCH_FINISHED');
  if (!m.home_team_id || !m.away_team_id) {
    throw new HttpError(409, 'Ekipe se znaju tek kad prethodno kolo završi.', 'TEAMS_UNKNOWN');
  }
  // Utakmica kreće od 0 : 0, osim ako je rezultat već upisan (npr. golovi iz tijeka).
  await c.query(
    `UPDATE matches SET kickoff_at = $2, status = 'live',
            home_score = COALESCE(home_score, 0), away_score = COALESCE(away_score, 0),
            result_at = COALESCE(result_at, $2)
      WHERE id = $1`, [matchId, at]);
}

/**
 * Bilježi stvarni kraj već završene utakmice i usklađuje zauzeće termina s njim.
 * Poziva se unutar transakcije, nakon što je status postavljen na 'finished'.
 */
export async function recordFinish(c: PoolClient, matchId: string, at: Date): Promise<FreedSlot | null> {
  const m = (await c.query(
    'SELECT starts_at, ends_at, kickoff_at, finished_at, venue_id FROM matches WHERE id = $1 FOR UPDATE', [matchId])).rows[0];
  if (!m || m.finished_at) return null;   // kraj je već zabilježen – ispravak rezultata ga ne mijenja

  const start: Date | null = m.starts_at, end: Date | null = m.ends_at;
  // Bez stisnutog početka najbolja procjena je zakazani početak (ako je već prošao).
  const kickoff: Date | null = m.kickoff_at ?? (start && start <= at ? start : null);
  // Rezultat upisan dugo nakon zakazanog kraja je naknadan unos, a ne utakmica od nekoliko sati.
  const late = !!end && at.getTime() > end.getTime() + MAX_OVERTIME_MIN * 60_000;
  let finished = late ? end! : at;
  if (kickoff && finished < kickoff) finished = kickoff;

  await c.query('UPDATE matches SET kickoff_at = $2, finished_at = $3 WHERE id = $1', [matchId, kickoff, finished]);

  // Zauzeće se mijenja samo za utakmicu koja je zakazana i odigrana u svom terminu.
  if (!start || !end || late || finished <= start || finished.getTime() === end.getTime()) return null;
  await c.query('SAVEPOINT finish_slot');
  try {
    await c.query('UPDATE matches SET ends_at = $2 WHERE id = $1', [matchId, finished]);
    await c.query(`UPDATE bookings SET during = tstzrange(lower(during), $2, '[)') WHERE match_id = $1`, [matchId, finished]);
    await c.query(`UPDATE team_slots SET during = tstzrange(lower(during), $2, '[)') WHERE match_id = $1`, [matchId, finished]);
    await c.query('RELEASE SAVEPOINT finish_slot');
  } catch (e) {
    // Produžetak se ne može upisati jer je teren (ekipa, sudac) poslije zauzet – ostaje zakazani termin.
    if ((e as { code?: string }).code !== '23P01') throw e;
    await c.query('ROLLBACK TO SAVEPOINT finish_slot');
    return null;
  }
  return finished < end && m.venue_id ? { venueId: m.venue_id, during: toRange(finished, end) } : null;
}
