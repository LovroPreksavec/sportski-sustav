import { Router } from 'express';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { pool, tx } from '../db.js';
import { HttpError, wrap } from '../lib/errors.js';
import { requireAuth } from '../lib/auth.js';
import { leagueAccess, matchAccess, requireLeagueManager, visibleLeagues } from '../lib/access.js';
import { advanceWinners } from '../lib/tournament.js';
import { matchSelect } from './leagues.js';
import { promoteDueKickoffs } from '../lib/match-clock.js';
import {
  playerStats, scoreFromEvents, scorerSummary,
  type MatchEvent, type RosterPlayer,
} from '../lib/events.js';

/**
 * Tijek utakmice (golovi i asistencije) i statistika koja iz njega slijedi.
 *
 * Unos je namjerno kratak: organizator odabere ekipu, strijelca i (ako liga bilježi asistencije)
 * asistenta. Rezultat utakmice se iz zapisa preračuna sam, pa tablica lige ostaje točna.
 *
 * Unosi ga voditelj natjecanja – globalni organizator ili vlasnik tog turnira.
 */
export const matchEvents = Router();
matchEvents.use(requireAuth);
matchEvents.use('/:id', matchAccess);

const EVENT_SELECT = `
  SELECT e.id, e.team_id, e.type, e.minute, e.added_minute, e.note, e.created_at,
         e.player_id, COALESCE(p.name, e.player_name) AS player_name,
         e.assist_player_id, COALESCE(ap.name, e.assist_name) AS assist_name
    FROM match_events e
    LEFT JOIN players p  ON p.id = e.player_id
    LEFT JOIN players ap ON ap.id = e.assist_player_id
   WHERE e.match_id = $1
   ORDER BY e.minute NULLS LAST, e.added_minute NULLS FIRST, e.created_at`;

const ROSTER_SELECT = `
  SELECT id, team_id, name, shirt_number, position, starter FROM players
   WHERE team_id = ANY($1::uuid[])
   ORDER BY array_position(ARRAY['FWD','MID','DEF','GK']::player_position[], position), shirt_number NULLS LAST, name`;

const shapeEvent = (r: Record<string, any>): MatchEvent => ({
  id: r.id, type: r.type, teamId: r.team_id, minute: r.minute, addedMinute: r.added_minute ?? null, note: r.note,
  playerId: r.player_id, playerName: r.player_name,
  assistPlayerId: r.assist_player_id, assistName: r.assist_name,
  createdAt: r.created_at,
});

/** Cijelo stanje jedne utakmice: tijek, sastavi za izbornik, tablica učinka i rezultat. */
async function matchPayload(matchId: string, canEdit: boolean, userId?: string) {
  const m = (await pool.query(`${matchSelect} WHERE m.id = $1`, [matchId])).rows[0];
  if (!m) throw new HttpError(404, 'Utakmica ne postoji.');
  const [evRows, rosterRows] = await Promise.all([
    pool.query(EVENT_SELECT, [matchId]),
    pool.query(ROSTER_SELECT, [[m.home_team_id, m.away_team_id]]),
  ]);
  const events = evRows.rows.map(shapeEvent);
  const roster: RosterPlayer[] = rosterRows.rows.map((p) => ({ id: p.id, name: p.name, shirtNumber: p.shirt_number, teamId: p.team_id }));
  const players = (teamId: string | null) => rosterRows.rows.filter((p) => teamId && p.team_id === teamId)
    .map((p) => ({ id: p.id, name: p.name, position: p.position, shirtNumber: p.shirt_number, starter: p.starter }));
  const fromEvents = scoreFromEvents(events, m.home_team_id, m.away_team_id);

  return {
    match: m,
    canEdit,
    // Početak, kraj i rezultat smije upisati i dodijeljeni sudac, ne samo voditelj natjecanja.
    canScore: canEdit || (!!userId && m.referee_id === userId),
    trackAssists: m.track_assists,
    events,
    teams: {
      home: { id: m.home_team_id, name: m.home_name, players: players(m.home_team_id) },
      away: { id: m.away_team_id, name: m.away_name, players: players(m.away_team_id) },
    },
    stats: playerStats(events, roster, m.home_team_id, m.away_team_id),
    scorers: scorerSummary(events, m.home_team_id, m.away_team_id),
    score: {
      fromEvents,
      recorded: m.home_score === null ? null : { home: m.home_score, away: m.away_score },
      // Upozorenje organizatoru: rezultat je upisan ručno i ne poklapa se sa zabilježenim golovima.
      matches: m.home_score === null
        ? fromEvents.home + fromEvents.away === 0
        : m.home_score === fromEvents.home && m.away_score === fromEvents.away,
    },
  };
}

/**
 * Rezultat se vodi iz tijeka utakmice dok utakmica traje.
 * Završenu utakmicu ne dira sam (sudac je već potvrdio rezultat) – organizator je usklađuje gumbom.
 */
async function syncScore(c: PoolClient, matchId: string, force = false) {
  const m = (await c.query(
    'SELECT home_team_id, away_team_id, status FROM matches WHERE id = $1 FOR UPDATE', [matchId])).rows[0];
  if (!m) throw new HttpError(404, 'Utakmica ne postoji.');
  if (m.status === 'finished' && !force) return;
  const rows = (await c.query('SELECT team_id FROM match_events WHERE match_id = $1', [matchId])).rows;
  const score = scoreFromEvents(rows.map((r) => ({ teamId: r.team_id })), m.home_team_id, m.away_team_id);
  await c.query(
    `UPDATE matches SET home_score = $2, away_score = $3, result_at = now(),
            status = CASE WHEN status = 'scheduled' THEN 'live' ELSE status END
      WHERE id = $1`, [matchId, score.home, score.away]);
  await advanceWinners(c, matchId);       // ako je eliminacija odigrana, pobjednik ide dalje
}

matchEvents.get('/:id/events', wrap(async (req, res) => {
  await promoteDueKickoffs(pool);
  res.json(await matchPayload(String(req.params.id), !!req.league?.canManage, req.user!.id));
}));

const eventBody = z.object({
  teamId: z.string().uuid(),
  type: z.enum(['goal', 'own_goal']).default('goal'),
  playerId: z.string().uuid().nullish(),
  assistPlayerId: z.string().uuid().nullish(),
  minute: z.number().int().min(0).max(200).nullish(),
  /** Nadoknada: 45+2 šalje se kao minute 45, addedMinute 2. */
  addedMinute: z.number().int().min(1).max(30).nullish(),
  note: z.string().max(200).nullish(),
}).refine((b) => !b.addedMinute || b.minute != null, { message: 'Nadoknada ide uz minutu (npr. 45+2).', path: ['addedMinute'] });

/** Jedan zapis u tijeku utakmice. Unosi ga samo organizator. */
matchEvents.post('/:id/events', requireLeagueManager, wrap(async (req, res) => {
  const b = eventBody.parse(req.body);
  const matchId = String(req.params.id);

  await tx(async (c) => {
    const m = (await c.query(
      `SELECT m.home_team_id, m.away_team_id, l.track_assists
         FROM matches m JOIN leagues l ON l.id = m.league_id WHERE m.id = $1 FOR UPDATE OF m`, [matchId])).rows[0];
    if (!m) throw new HttpError(404, 'Utakmica ne postoji.');
    if (b.teamId !== m.home_team_id && b.teamId !== m.away_team_id) {
      throw new HttpError(400, 'Ta ekipa ne igra ovu utakmicu.', 'TEAM_NOT_IN_MATCH');
    }
    const other = b.teamId === m.home_team_id ? m.away_team_id : m.home_team_id;
    // Kod autogola je strijelac igrač ekipe kojoj gol nije pripisan.
    const scorerTeam = b.type === 'own_goal' ? other : b.teamId;

    /** Igrač mora biti u sastavu one ekipe kojoj zapis pripada. */
    const check = async (playerId: string, teamId: string, what: string) => {
      const p = (await c.query('SELECT id, name, team_id FROM players WHERE id = $1', [playerId])).rows[0];
      if (!p) throw new HttpError(404, `${what} nije u sastavu.`, 'PLAYER_NOT_FOUND');
      if (p.team_id !== teamId) throw new HttpError(400, `${what} ne igra za tu ekipu.`, 'PLAYER_WRONG_TEAM');
      return p.name as string;
    };

    const scorerName = b.playerId ? await check(b.playerId, scorerTeam, 'Strijelac') : null;
    let assistName: string | null = null;
    if (b.assistPlayerId) {
      if (b.type !== 'goal') throw new HttpError(400, 'Autogol nema asistenciju.', 'NO_ASSIST_ON_OWN_GOAL');
      if (!m.track_assists) throw new HttpError(400, 'Ovo natjecanje ne bilježi asistencije.', 'ASSISTS_OFF');
      if (b.assistPlayerId === b.playerId) throw new HttpError(400, 'Strijelac ne može asistirati sam sebi.', 'ASSIST_IS_SCORER');
      assistName = await check(b.assistPlayerId, b.teamId, 'Asistent');
    }

    await c.query(
      `INSERT INTO match_events(match_id, team_id, type, player_id, player_name, assist_player_id, assist_name, minute, added_minute, note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [matchId, b.teamId, b.type, b.playerId ?? null, scorerName, b.assistPlayerId ?? null, assistName,
       b.minute ?? null, b.addedMinute ?? null, b.note?.trim() || null, req.user!.id]);
    await syncScore(c, matchId);
  });

  res.status(201).json(await matchPayload(matchId, true));
}));

matchEvents.delete('/:id/events/:eventId', requireLeagueManager, wrap(async (req, res) => {
  const matchId = String(req.params.id);
  await tx(async (c) => {
    const { rowCount } = await c.query('DELETE FROM match_events WHERE id = $1 AND match_id = $2',
      [req.params.eventId, matchId]);
    if (!rowCount) throw new HttpError(404, 'Taj zapis ne postoji.');
    await syncScore(c, matchId);
  });
  res.json(await matchPayload(matchId, true));
}));

/** Prepisivanje rezultata iz tijeka utakmice (za već završenu utakmicu koja se ne poklapa). */
matchEvents.post('/:id/events/apply-score', requireLeagueManager, wrap(async (req, res) => {
  const matchId = String(req.params.id);
  await tx((c) => syncScore(c, matchId, true));
  res.json(await matchPayload(matchId, true));
}));

// --- Statistika igrača ---

/**
 * Doprinosi igrača razloženi u retke (gol, autogol, asistencija), pa ih je lako zbrajati
 * po ligi, po igraču ili po sezoni. $1 je uvjet nad utakmicama koji pozivatelj dodaje.
 */
const CONTRIBUTIONS = (where: string) => `
  SELECT e.player_id AS player_id, e.player_name AS snapshot, m.league_id, e.match_id,
         (e.type = 'goal')::int AS goals, 0 AS assists, (e.type = 'own_goal')::int AS own_goals
    FROM match_events e JOIN matches m ON m.id = e.match_id
   WHERE e.player_id IS NOT NULL AND ${where}
  UNION ALL
  SELECT e.assist_player_id, e.assist_name, m.league_id, e.match_id, 0, 1, 0
    FROM match_events e JOIN matches m ON m.id = e.match_id
   WHERE e.assist_player_id IS NOT NULL AND ${where}`;

export const leagueStats = Router();
leagueStats.use(requireAuth);
leagueStats.use('/:id', leagueAccess);

/** Najbolji strijelci (i asistenti) jednog natjecanja. */
leagueStats.get('/:id/scorers', wrap(async (req, res) => {
  const l = (await pool.query('SELECT id, name, season, season_label, track_assists FROM leagues WHERE id = $1', [req.params.id])).rows[0];
  if (!l) throw new HttpError(404, 'Liga ne postoji.');
  const { rows } = await pool.query(
    `WITH c AS (${CONTRIBUTIONS('m.league_id = $1')})
     SELECT c.player_id, COALESCE(p.name, max(c.snapshot)) AS player_name, p.shirt_number, p.team_id, t.name AS team_name,
            sum(c.goals)::int AS goals, sum(c.assists)::int AS assists, sum(c.own_goals)::int AS own_goals,
            count(DISTINCT c.match_id)::int AS matches
       FROM c LEFT JOIN players p ON p.id = c.player_id LEFT JOIN teams t ON t.id = p.team_id
      GROUP BY c.player_id, p.name, p.shirt_number, p.team_id, t.name
      ORDER BY goals DESC, assists DESC, player_name`, [req.params.id]);
  res.json({
    leagueId: l.id, leagueName: l.name, season: l.season, seasonLabel: l.season_label, trackAssists: l.track_assists,
    rows: rows.map((r) => ({
      playerId: r.player_id, playerName: r.player_name, shirtNumber: r.shirt_number,
      teamId: r.team_id, teamName: r.team_name,
      goals: r.goals, assists: r.assists, ownGoals: r.own_goals, matches: r.matches,
    })),
  });
}));

/**
 * Sažetak strijelaca po utakmicama jednog natjecanja – za popis utakmica,
 * gdje uz rezultat stoji tko je zabio (bez dohvaćanja svake utakmice posebno).
 */
leagueStats.get('/:id/events', wrap(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT m.id AS match_id, m.home_team_id, m.away_team_id,
            e.id, e.team_id, e.type, e.minute, e.added_minute, e.note, e.created_at,
            e.player_id, COALESCE(p.name, e.player_name) AS player_name,
            e.assist_player_id, COALESCE(ap.name, e.assist_name) AS assist_name
       FROM match_events e
       JOIN matches m ON m.id = e.match_id
       LEFT JOIN players p  ON p.id = e.player_id
       LEFT JOIN players ap ON ap.id = e.assist_player_id
      WHERE m.league_id = $1
      ORDER BY e.minute NULLS LAST, e.added_minute NULLS FIRST, e.created_at`, [req.params.id]);

  const byMatch = new Map<string, { home: string; away: string; events: MatchEvent[] }>();
  for (const r of rows) {
    if (!byMatch.has(r.match_id)) byMatch.set(r.match_id, { home: r.home_team_id, away: r.away_team_id, events: [] });
    byMatch.get(r.match_id)!.events.push(shapeEvent(r));
  }
  const out: Record<string, { home: string[]; away: string[] }> = {};
  for (const [matchId, m] of byMatch) out[matchId] = scorerSummary(m.events, m.home, m.away);
  res.json(out);
}));

export const playerStatsRouter = Router();
playerStatsRouter.use(requireAuth);

/**
 * Učinak jednog igrača kroz godine.
 *
 * Svako izdanje turnira je zasebna liga sa svojom sezonom, pa je "kroz godine" zbroj po izdanjima:
 * izdanja istog ciklusa (league_series) se grupiraju zajedno, a prošlogodišnji turnir je
 * jednostavno izdanje s manjom sezonom.
 */
playerStatsRouter.get('/:id/stats', wrap(async (req, res) => {
  const u = req.user!;
  const p = (await pool.query(
    `SELECT p.id, p.name, p.position, p.shirt_number, p.starter, p.team_id, t.name AS team_name
       FROM players p JOIN teams t ON t.id = p.team_id WHERE p.id = $1`, [req.params.id])).rows[0];
  if (!p) throw new HttpError(404, 'Igrač ne postoji.');

  const { rows } = await pool.query(
    `WITH c AS (${CONTRIBUTIONS('(e.player_id = $1 OR e.assist_player_id = $1)')})
     SELECT l.id AS league_id, l.name AS league_name, l.sport, l.status, l.season, l.season_label,
            s.id AS series_id, s.name AS series_name,
            sum(c.goals)::int AS goals, sum(c.assists)::int AS assists, sum(c.own_goals)::int AS own_goals,
            count(DISTINCT c.match_id)::int AS matches
       FROM c JOIN leagues l ON l.id = c.league_id LEFT JOIN league_series s ON s.id = l.series_id
      WHERE c.player_id = $1 AND ${visibleLeagues('$2', '$3')}
      GROUP BY l.id, l.name, l.sport, l.status, l.season, l.season_label, s.id, s.name
      ORDER BY l.season DESC, l.name`, [req.params.id, u.id, u.role === 'organizer']);

  const seasons = rows.map((r) => ({
    leagueId: r.league_id, leagueName: r.league_name, sport: r.sport, status: r.status,
    season: r.season, seasonLabel: r.season_label, seriesId: r.series_id, seriesName: r.series_name,
    goals: r.goals, assists: r.assists, ownGoals: r.own_goals, matches: r.matches,
  }));
  const sum = (k: 'goals' | 'assists' | 'ownGoals' | 'matches') => seasons.reduce((a, x) => a + x[k], 0);

  res.json({
    player: {
      id: p.id, name: p.name, position: p.position, shirtNumber: p.shirt_number, starter: p.starter,
      teamId: p.team_id, teamName: p.team_name,
    },
    seasons,
    totals: { goals: sum('goals'), assists: sum('assists'), ownGoals: sum('ownGoals'), matches: sum('matches'), editions: seasons.length },
  });
}));
