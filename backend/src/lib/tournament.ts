import type { PoolClient } from 'pg';
import { pool, type Queryable } from '../db.js';
import { HttpError } from './errors.js';
import { roundRobin } from './fixtures.js';
import { computeStandings } from './standings.js';
import {
  knockoutBracket, leaguePhaseRounds, loserOf, winnerOf, type BracketMatch,
} from './brackets.js';

/**
 * Stvaranje rasporeda prema formatu natjecanja i vođenje ždrijeba.
 *
 *  - `league`   – svatko protiv svakoga (round-robin), pobjednik je prvi na tablici;
 *  - `knockout` – eliminacija: tko izgubi ispada, uz neobaveznu utakmicu za 3. mjesto;
 *  - `hybrid`   – ligaška faza u kojoj svaka ekipa igra zadani broj utakmica, a najbolji
 *                 prelaze u eliminaciju (format po uzoru na noviju Ligu prvaka).
 */
export interface TournamentSettings {
  id: string;
  format: 'league' | 'knockout' | 'hybrid';
  rounds: 1 | 2;
  third_place: boolean;
  league_matches: number | null;
  knockout_teams: number | null;
  points_win: number; points_draw: number; points_loss: number;
}

/** Koliko ekipa prelazi u eliminaciju ako organizator nije odredio (polovica, najmanje dvije). */
export const defaultKnockoutTeams = (teams: number) => Math.max(2, Math.min(teams, 2 ** Math.floor(Math.log2(Math.max(2, Math.floor(teams / 2))))));
/** Koliko utakmica u ligaškoj fazi ako organizator nije odredio. */
export const defaultLeagueMatches = (teams: number) => Math.max(1, Math.min(teams - 1, 3));

/** Upis ždrijeba: izvori (pobjednik/gubitnik) pokazuju na već upisane utakmice ranijih kola. */
async function insertBracket(c: PoolClient, leagueId: string, bracket: BracketMatch[], roundOffset: number) {
  const ids = new Map<string, string>();
  for (const m of bracket) {
    const src = (from: BracketMatch['homeFrom']) => (from ? ids.get(`${from.round}:${from.slot}`) ?? null : null);
    const { rows } = await c.query(
      `INSERT INTO matches(league_id, round, phase, bracket_round, slot, label,
                           home_team_id, away_team_id, home_seed, away_seed,
                           home_source_id, away_source_id, home_source_role, away_source_role)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
      [leagueId, roundOffset + m.round, m.phase, m.round, m.slot, m.label,
       m.home, m.away, m.homeSeed, m.awaySeed,
       src(m.homeFrom), src(m.awayFrom), m.homeFrom?.role ?? null, m.awayFrom?.role ?? null]);
    ids.set(`${m.round}:${m.slot}`, rows[0].id);
  }
}

export interface GenerateResult { matches: number; leagueMatches: number; knockoutMatches: number }

/** Generira cijeli raspored natjecanja. Poziva se unutar transakcije. */
export async function generateFixtures(
  c: PoolClient, l: TournamentSettings, teamIds: string[],
): Promise<GenerateResult> {
  const n = teamIds.length;
  if (n < 2) throw new HttpError(400, 'Natjecanje treba najmanje 2 ekipe.');

  let leagueMatches = 0;
  let knockoutMatches = 0;

  const insertLeague = async (maxRounds?: number) => {
    const pairs = roundRobin(teamIds, l.rounds).filter((p) => !maxRounds || p.round <= maxRounds);
    for (const p of pairs) {
      await c.query(
        `INSERT INTO matches(league_id, round, phase, home_team_id, away_team_id) VALUES ($1,$2,'league',$3,$4)`,
        [l.id, p.round, p.home, p.away]);
    }
    return { count: pairs.length, rounds: pairs.reduce((max, p) => Math.max(max, p.round), 0) };
  };

  if (l.format === 'league') {
    leagueMatches = (await insertLeague()).count;
  } else if (l.format === 'knockout') {
    const { matches } = knockoutBracket(teamIds, { thirdPlace: l.third_place });
    await insertBracket(c, l.id, matches, 0);
    knockoutMatches = matches.length;
  } else {
    // Kombinacija: ligaška faza (svaka ekipa igra zadani broj utakmica) pa eliminacija najboljih.
    const wanted = l.league_matches ?? defaultLeagueMatches(n);
    const phaseRounds = leaguePhaseRounds(n, wanted);
    const league = await insertLeague(phaseRounds);
    leagueMatches = league.count;

    const qualifiers = Math.min(l.knockout_teams ?? defaultKnockoutTeams(n), n);
    if (qualifiers < 2) throw new HttpError(400, 'U eliminaciju moraju proći najmanje 2 ekipe.');
    // Ekipe se znaju tek kad ligaška faza završi, pa ždrijeb nosi samo mjesta nositelja.
    const { matches } = knockoutBracket(Array<string | null>(qualifiers).fill(null), { thirdPlace: l.third_place });
    await insertBracket(c, l.id, matches, league.rounds);
    knockoutMatches = matches.length;
  }

  return { matches: leagueMatches + knockoutMatches, leagueMatches, knockoutMatches };
}

/** Tablica ligaške faze (utakmice eliminacije se u nju ne broje). */
export async function leagueStandings(c: Queryable, l: TournamentSettings & { name?: string }) {
  const teams = await c.query(
    `SELECT t.id, t.name FROM league_teams lt JOIN teams t ON t.id = lt.team_id WHERE lt.league_id = $1`, [l.id]);
  const played = await c.query(
    `SELECT home_team_id, away_team_id, home_score, away_score FROM matches
      WHERE league_id = $1 AND phase = 'league' AND status = 'finished'
        AND home_team_id IS NOT NULL AND away_team_id IS NOT NULL`, [l.id]);
  return computeStandings(teams.rows, played.rows, l);
}

/**
 * Pobjednik ide dalje: upisuje se u utakmice koje na njega čekaju.
 * Dira samo one koje još nisu počele – ispravak rezultata ne mijenja već odigranu utakmicu.
 */
export async function advanceWinners(c: Queryable, matchId: string): Promise<void> {
  const { rows } = await c.query(
    `SELECT id, status, home_team_id, away_team_id, home_score, away_score, home_pens, away_pens
       FROM matches WHERE id = $1`, [matchId]);
  const m = rows[0];
  if (!m || m.status !== 'finished') return;
  const winner = winnerOf(m);
  if (!winner) return;                       // neriješeno bez jedanaesteraca – nema tko dalje
  const loser = loserOf(m);

  for (const side of ['home', 'away'] as const) {
    const other = side === 'home' ? 'away' : 'home';
    await c.query(
      `UPDATE matches
          SET ${side}_team_id = CASE WHEN ${side}_source_role = 'winner' THEN $2::uuid ELSE $3::uuid END
        WHERE ${side}_source_id = $1 AND status = 'scheduled'
          AND (CASE WHEN ${side}_source_role = 'winner' THEN $2::uuid ELSE $3::uuid END)
              IS DISTINCT FROM ${other}_team_id`,
      [matchId, winner, loser]);
  }
}

/**
 * Popunjavanje eliminacije iz tablice ligaške faze (kombinirani format).
 * Mjesta nositelja su upisana u ždrijebu, pa se samo zamijene ekipama s tablice.
 */
export async function seedKnockout(c: PoolClient, leagueId: string, force = false): Promise<number> {
  const { rows } = await c.query(
    `SELECT id, format, rounds, third_place, league_matches, knockout_teams, points_win, points_draw, points_loss
       FROM leagues WHERE id = $1`, [leagueId]);
  const l = rows[0] as TournamentSettings;
  if (!l) throw new HttpError(404, 'Natjecanje ne postoji.');
  if (l.format !== 'hybrid') throw new HttpError(400, 'Eliminacija se popunjava iz tablice samo u kombiniranom formatu.', 'NOT_HYBRID');

  const left = (await c.query(
    `SELECT count(*)::int AS n FROM matches WHERE league_id = $1 AND phase = 'league' AND status <> 'finished'`,
    [leagueId])).rows[0].n;
  if (left > 0 && !force) {
    throw new HttpError(409, `Ligaška faza još traje – preostalo je ${left} utakmica.`, 'LEAGUE_PHASE_OPEN');
  }

  const table = await leagueStandings(c, l);
  const slots = (await c.query(
    `SELECT id, home_seed, away_seed FROM matches
      WHERE league_id = $1 AND phase <> 'league' AND (home_seed IS NOT NULL OR away_seed IS NOT NULL)
      ORDER BY bracket_round, slot`, [leagueId])).rows;

  let filled = 0;
  for (const s of slots) {
    const team = (seed: number | null) => (seed && table[seed - 1] ? table[seed - 1].teamId : null);
    const home = team(s.home_seed);
    const away = team(s.away_seed);
    if (!home && !away) continue;
    const { rowCount } = await c.query(
      `UPDATE matches SET home_team_id = COALESCE($2, home_team_id), away_team_id = COALESCE($3, away_team_id)
        WHERE id = $1 AND status = 'scheduled'`, [s.id, home, away]);
    filled += rowCount ?? 0;
  }
  return filled;
}

/** Nakon odigrane utakmice ligaške faze: ako je faza gotova, eliminacija se popuni sama. */
export async function maybeSeedKnockout(c: PoolClient, leagueId: string): Promise<void> {
  const { rows } = await c.query('SELECT format FROM leagues WHERE id = $1', [leagueId]);
  if (rows[0]?.format !== 'hybrid') return;
  await seedKnockout(c, leagueId).catch(() => undefined);   // još traje -> pokušat ćemo poslije
}

export interface BracketMatchView {
  id: string; round: number; bracketRound: number; slot: number; phase: 'knockout' | 'third_place';
  label: string | null; status: string;
  homeTeamId: string | null; homeName: string | null; awayTeamId: string | null; awayName: string | null;
  homeSeed: number | null; awaySeed: number | null;
  homeSourceId: string | null; awaySourceId: string | null;
  homeSourceRole: string | null; awaySourceRole: string | null;
  homeScore: number | null; awayScore: number | null; homePens: number | null; awayPens: number | null;
  startsAt: string | null; venueName: string | null;
  winnerTeamId: string | null;
  /** Odigrano, a pobjednika nema – treba upisati jedanaesterce. */
  needsWinner: boolean;
}

/** Ždrijeb za prikaz: kola od prvog prema finalu, pa utakmica za 3. mjesto i prvak. */
export async function bracketView(leagueId: string) {
  const { rows } = await pool.query(
    `SELECT m.id, m.round, m.bracket_round, m.slot, m.phase, m.label, m.status,
            m.home_team_id, h.name AS home_name, m.away_team_id, a.name AS away_name,
            m.home_seed, m.away_seed, m.home_source_id, m.away_source_id, m.home_source_role, m.away_source_role,
            m.home_score, m.away_score, m.home_pens, m.away_pens, m.starts_at, v.name AS venue_name
       FROM matches m
       LEFT JOIN teams h ON h.id = m.home_team_id
       LEFT JOIN teams a ON a.id = m.away_team_id
       LEFT JOIN venues v ON v.id = m.venue_id
      WHERE m.league_id = $1 AND m.phase <> 'league'
      ORDER BY m.bracket_round, m.slot`, [leagueId]);

  const shape = (r: Record<string, any>): BracketMatchView => {
    const scored = {
      home_team_id: r.home_team_id, away_team_id: r.away_team_id,
      home_score: r.home_score, away_score: r.away_score, home_pens: r.home_pens, away_pens: r.away_pens,
    };
    const winner = winnerOf(scored);
    return {
      id: r.id, round: r.round, bracketRound: r.bracket_round, slot: r.slot, phase: r.phase,
      label: r.label, status: r.status,
      homeTeamId: r.home_team_id, homeName: r.home_name, awayTeamId: r.away_team_id, awayName: r.away_name,
      homeSeed: r.home_seed, awaySeed: r.away_seed,
      homeSourceId: r.home_source_id, awaySourceId: r.away_source_id,
      homeSourceRole: r.home_source_role, awaySourceRole: r.away_source_role,
      homeScore: r.home_score, awayScore: r.away_score, homePens: r.home_pens, awayPens: r.away_pens,
      startsAt: r.starts_at, venueName: r.venue_name,
      winnerTeamId: winner,
      needsWinner: r.status === 'finished' && !winner,
    };
  };

  const all = rows.map(shape);
  const knockout = all.filter((m) => m.phase === 'knockout');
  const maxRound = knockout.reduce((max, m) => Math.max(max, m.bracketRound), 0);
  const rounds = [...new Set(knockout.map((m) => m.bracketRound))].sort((x, y) => x - y)
    .map((bracketRound) => ({
      bracketRound,
      label: knockout.find((m) => m.bracketRound === bracketRound)?.label ?? `${bracketRound}. kolo`,
      matches: knockout.filter((m) => m.bracketRound === bracketRound),
    }));
  const final = knockout.find((m) => m.bracketRound === maxRound) ?? null;
  const thirdPlace = all.find((m) => m.phase === 'third_place') ?? null;

  return {
    rounds,
    thirdPlace,
    champion: final?.winnerTeamId
      ? { teamId: final.winnerTeamId, name: final.winnerTeamId === final.homeTeamId ? final.homeName : final.awayName }
      : null,
    thirdPlaceTeam: thirdPlace?.winnerTeamId
      ? { teamId: thirdPlace.winnerTeamId, name: thirdPlace.winnerTeamId === thirdPlace.homeTeamId ? thirdPlace.homeName : thirdPlace.awayName }
      : null,
  };
}
