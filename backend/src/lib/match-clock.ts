import type { PoolClient } from 'pg';
import type { Queryable } from '../db.js';
import { HttpError } from './errors.js';
import { toRange } from './range.js';

/**
 * Stvarni početak i kraj utakmice.
 *
 * Kraj se ne zna unaprijed (nadoknada), pa se pri zakazivanju teren zauzme za uobičajeno trajanje,
 * a kad organizator ili sudac stisne "Završi utakmicu", zauzeće terena, ekipa i suca svede se na
 * stvarno trajanje: raniji kraj oslobađa teren, a kasniji ga produži – ako je teren poslije slobodan.
 *
 * Početak se smije i najaviti unaprijed (npr. "kreće u 18:15"): utakmica tada ostaje zakazana, svi vide
 * najavljeno vrijeme, a kad ono dođe, sama prelazi u "uživo" (promoteDueKickoffs).
 * Između početka i kraja bilježe se kraj prvog i početak drugog poluvremena – po njima se računa minuta.
 */

/** Koliko utakmica smije trajati preko zakazanog kraja (nadoknada, produžeci, jedanaesterci). */
export const MAX_OVERTIME_MIN = 60;
/** Ovoliko unaprijed vrijeme se još smatra "sada" (sat na uređaju ne mora biti točan). */
const FUTURE_TOLERANCE_MS = 2 * 60_000;
/** Najdalje unaprijed koliko se početak smije najaviti. */
const MAX_KICKOFF_AHEAD_MS = 30 * 24 * 60 * 60_000;

/** Oslobođeni dio termina – za obavijest onima koji prate taj teren. */
export interface FreedSlot { venueId: string; during: string }

/**
 * Označava početak utakmice. Vrijeme se smije upisati naknadno (organizator je zaboravio stisnuti)
 * ili unaprijed – tada je to najavljeni početak, a utakmica ostaje zakazana dok on ne dođe.
 */
export async function recordKickoff(c: PoolClient, matchId: string, at: Date) {
  const future = at.getTime() > Date.now() + FUTURE_TOLERANCE_MS;
  if (at.getTime() > Date.now() + MAX_KICKOFF_AHEAD_MS) {
    throw new HttpError(400, 'Početak se može najaviti najviše 30 dana unaprijed.', 'KICKOFF_TOO_FAR');
  }
  const m = (await c.query(
    `SELECT status, home_team_id, away_team_id, ends_at, halftime_at, home_score, away_score,
            (SELECT count(*)::int FROM match_events e WHERE e.match_id = m.id) AS events
       FROM matches m WHERE id = $1 FOR UPDATE`, [matchId])).rows[0];
  if (!m) throw new HttpError(404, 'Utakmica ne postoji.');
  if (m.status === 'finished') throw new HttpError(409, 'Utakmica je već završena.', 'MATCH_FINISHED');
  if (!m.home_team_id || !m.away_team_id) {
    throw new HttpError(409, 'Ekipe se znaju tek kad prethodno kolo završi.', 'TEAMS_UNKNOWN');
  }

  if (future) {
    // Teren je zauzet do kraja termina, pa utakmica ne može početi tek nakon njega.
    if (m.ends_at && at >= m.ends_at) {
      throw new HttpError(400, 'Najavljeni početak mora biti prije kraja zakazanog termina.', 'KICKOFF_AFTER_SLOT');
    }
    // Slučajno stisnut početak smije se pomaknuti unaprijed dok se na utakmici još ništa nije dogodilo.
    if (m.status === 'live' && (m.events > 0 || m.halftime_at || m.home_score > 0 || m.away_score > 0)) {
      throw new HttpError(409, 'Utakmica je već u tijeku – početak se može ispraviti samo unatrag.', 'MATCH_UNDERWAY');
    }
    await c.query(
      `UPDATE matches SET kickoff_at = $2, status = 'scheduled', halftime_at = NULL, second_half_at = NULL,
              home_score = CASE WHEN status = 'live' THEN NULL ELSE home_score END,
              away_score = CASE WHEN status = 'live' THEN NULL ELSE away_score END,
              result_at  = CASE WHEN status = 'live' THEN NULL ELSE result_at END
        WHERE id = $1`, [matchId, at]);
    return;
  }

  if (m.halftime_at && at >= m.halftime_at) {
    throw new HttpError(400, 'Početak mora biti prije kraja prvog poluvremena.', 'KICKOFF_AFTER_HALFTIME');
  }
  // Utakmica kreće od 0 : 0, osim ako je rezultat već upisan (npr. golovi iz tijeka).
  await c.query(
    `UPDATE matches SET kickoff_at = $2, status = 'live',
            home_score = COALESCE(home_score, 0), away_score = COALESCE(away_score, 0),
            result_at = COALESCE(result_at, $2)
      WHERE id = $1`, [matchId, at]);
}

/** Utakmice kojima je došao najavljeni početak idu "uživo". Zove se pri čitanju utakmica i periodički. */
export async function promoteDueKickoffs(db: Queryable) {
  const { rowCount } = await db.query(
    `UPDATE matches SET status = 'live',
            home_score = COALESCE(home_score, 0), away_score = COALESCE(away_score, 0),
            result_at = COALESCE(result_at, kickoff_at)
      WHERE status = 'scheduled' AND kickoff_at <= now()
        AND home_team_id IS NOT NULL AND away_team_id IS NOT NULL`);
  return rowCount ?? 0;
}

export type Half = 'halftime' | 'second_half';

/**
 * Kraj prvog ili početak drugog poluvremena (sada ili upisano vrijeme, ne u budućnosti).
 * Kraj prvog poluvremena smije se ispravljati dok drugo ne počne.
 */
export async function recordHalf(c: PoolClient, matchId: string, half: Half, at: Date) {
  if (at.getTime() > Date.now() + FUTURE_TOLERANCE_MS) {
    throw new HttpError(400, 'Vrijeme poluvremena ne može biti u budućnosti.', 'HALF_IN_FUTURE');
  }
  const m = (await c.query(
    'SELECT status, kickoff_at, halftime_at, second_half_at FROM matches WHERE id = $1 FOR UPDATE', [matchId])).rows[0];
  if (!m) throw new HttpError(404, 'Utakmica ne postoji.');
  if (m.status === 'finished') throw new HttpError(409, 'Utakmica je već završena.', 'MATCH_FINISHED');
  if (m.status !== 'live' || !m.kickoff_at || m.kickoff_at > at) {
    throw new HttpError(409, 'Utakmica još nije počela.', 'MATCH_NOT_STARTED');
  }
  if (half === 'halftime') {
    if (m.second_half_at) throw new HttpError(409, 'Drugo poluvrijeme je već počelo.', 'SECOND_HALF_STARTED');
    await c.query('UPDATE matches SET halftime_at = $2 WHERE id = $1', [matchId, at]);
    return;
  }
  if (!m.halftime_at) throw new HttpError(409, 'Prvo zabilježi kraj prvog poluvremena.', 'NO_HALFTIME');
  if (at < m.halftime_at) throw new HttpError(400, 'Drugo poluvrijeme ne može početi prije kraja prvog.', 'SECOND_HALF_BEFORE_HALFTIME');
  await c.query('UPDATE matches SET second_half_at = $2 WHERE id = $1', [matchId, at]);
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
  // Najavljeni početak koji još nije došao ne vrijedi – utakmica je završena prije njega.
  const stamped: Date | null = m.kickoff_at && m.kickoff_at <= at ? m.kickoff_at : null;
  const kickoff: Date | null = stamped ?? (start && start <= at ? start : null);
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
