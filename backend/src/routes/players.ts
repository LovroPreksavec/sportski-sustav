import { Router } from 'express';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { pool, tx } from '../db.js';
import { HttpError, wrap } from '../lib/errors.js';
import { requireAuth, type AuthUser } from '../lib/auth.js';
import { computeFormation, type Position } from '../lib/formation.js';

/** Sastav ekipe: igrači, njihove pozicije i formacija. Montira se na /teams. */
export const players = Router();
players.use(requireAuth);

const MAX_ROSTER = 30;
const position = z.enum(['GK', 'DEF', 'MID', 'FWD']);

const playerBody = z.object({
  name: z.string().min(2).max(80),
  position: position.default('MID'),
  shirtNumber: z.number().int().min(1).max(99).nullish(),
  starter: z.boolean().default(true),
});

/**
 * Redom kojim se i broji: napad, vezni red, obrana, vratar – prva postava prije klupe.
 * Unutar linije redom kojim ih je kapetan složio (slijeva nadesno), pa nesloženi po broju na dresu.
 */
const SELECT_PLAYERS = `SELECT id, team_id, name, position, shirt_number, starter, line_order FROM players WHERE team_id = $1
  ORDER BY starter DESC, array_position(ARRAY['FWD','MID','DEF','GK']::player_position[], position),
           line_order NULLS LAST, shirt_number NULLS LAST, name`;

/** Sastav mijenja kapetan ekipe ili organizator. */
async function assertManager(c: PoolClient | typeof pool, teamId: string, user: AuthUser) {
  const { rows } = await c.query('SELECT captain_id FROM teams WHERE id = $1', [teamId]);
  if (!rows[0]) throw new HttpError(404, 'Ekipa ne postoji.');
  if (user.role === 'organizer' || rows[0].captain_id === user.id) return;
  throw new HttpError(403, 'Sastav ekipe slaže njezin kapetan ili organizator.', 'NOT_TEAM_CAPTAIN');
}

/** Format po kojem se računa formacija: tražena liga, inače prva liga u kojoj ekipa igra. */
async function formatFor(teamId: string, leagueId?: string) {
  const { rows } = await pool.query(
    `SELECT l.id, l.name, l.sport, l.status, l.outfield_players, l.has_goalkeeper
       FROM league_teams lt JOIN leagues l ON l.id = lt.league_id
      WHERE lt.team_id = $1 ORDER BY l.created_at DESC`, [teamId]);
  const chosen = (leagueId && rows.find((l) => l.id === leagueId)) || rows[0] || null;
  return {
    leagues: rows,
    league: chosen,
    rules: {
      outfieldPlayers: chosen?.outfield_players ?? 10,
      hasGoalkeeper: chosen?.has_goalkeeper ?? true,
    },
  };
}

const shape = (r: { id: string; name: string; position: Position; shirt_number: number | null; starter: boolean; line_order?: number | null }) =>
  ({ id: r.id, name: r.name, position: r.position, shirtNumber: r.shirt_number, starter: r.starter, order: r.line_order ?? null });

/** Prikaz ekipe: kapetan, igrači po pozicijama i formacija prema formatu natjecanja. */
players.get('/:id', wrap(async (req, res) => {
  const t = (await pool.query(
    `SELECT t.id, t.name, t.captain_id, u.name AS captain_name FROM teams t
       LEFT JOIN users u ON u.id = t.captain_id WHERE t.id = $1`, [req.params.id])).rows[0];
  if (!t) throw new HttpError(404, 'Ekipa ne postoji.');
  const { leagueId } = z.object({ leagueId: z.string().uuid().optional() }).parse(req.query);
  const roster = (await pool.query(SELECT_PLAYERS, [t.id])).rows;
  const { leagues, league, rules } = await formatFor(t.id, leagueId);
  res.json({
    ...t,
    canManage: req.user!.role === 'organizer' || t.captain_id === req.user!.id,
    leagues,
    league,
    players: roster.map(shape),
    formation: computeFormation(roster.map((p) => ({ position: p.position, starter: p.starter })), rules),
  });
}));

players.get('/:id/players', wrap(async (req, res) => {
  const { rows } = await pool.query(SELECT_PLAYERS, [req.params.id]);
  res.json(rows.map(shape));
}));

players.post('/:id/players', wrap(async (req, res) => {
  const b = playerBody.parse(req.body);
  const teamId = String(req.params.id);
  await assertManager(pool, teamId, req.user!);
  const n = (await pool.query('SELECT count(*)::int AS n FROM players WHERE team_id = $1', [teamId])).rows[0].n;
  if (n >= MAX_ROSTER) throw new HttpError(400, `Ekipa može imati najviše ${MAX_ROSTER} igrača.`);
  try {
    const { rows } = await pool.query(
      `INSERT INTO players(team_id, name, position, shirt_number, starter) VALUES ($1,$2,$3,$4,$5)
       RETURNING id, team_id, name, position, shirt_number, starter, line_order`,
      [teamId, b.name.trim(), b.position, b.shirtNumber ?? null, b.starter]);
    res.status(201).json(shape(rows[0]));
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw new HttpError(409, 'Taj broj na dresu već nosi drugi igrač.', 'SHIRT_TAKEN');
    throw e;
  }
}));

players.patch('/:id/players/:playerId', wrap(async (req, res) => {
  const b = playerBody.partial().parse(req.body);
  const teamId = String(req.params.id);
  await assertManager(pool, teamId, req.user!);
  try {
    const { rows } = await pool.query(
      `UPDATE players SET name = COALESCE($3, name), position = COALESCE($4, position),
              shirt_number = CASE WHEN $6 THEN $5 ELSE shirt_number END, starter = COALESCE($7, starter)
        WHERE id = $2 AND team_id = $1
        RETURNING id, team_id, name, position, shirt_number, starter, line_order`,
      [teamId, req.params.playerId, b.name?.trim() ?? null, b.position ?? null,
       b.shirtNumber ?? null, 'shirtNumber' in b, b.starter ?? null]);
    if (!rows[0]) throw new HttpError(404, 'Igrač ne postoji u toj ekipi.');
    res.json(shape(rows[0]));
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw new HttpError(409, 'Taj broj na dresu već nosi drugi igrač.', 'SHIRT_TAKEN');
    throw e;
  }
}));

players.delete('/:id/players/:playerId', wrap(async (req, res) => {
  await assertManager(pool, String(req.params.id), req.user!);
  await pool.query('DELETE FROM players WHERE id = $1 AND team_id = $2', [req.params.playerId, req.params.id]);
  res.status(204).end();
}));

/**
 * Slaganje formacije odjednom: pozicija, prva postava i mjesto unutar linije za više igrača.
 * Igrač koji promijeni liniju (ili ode na klupu) bez zadanog mjesta ide na kraj nove linije.
 */
players.put('/:id/lineup', wrap(async (req, res) => {
  const b = z.object({
    players: z.array(z.object({
      id: z.string().uuid(), position: position.optional(), starter: z.boolean().optional(),
      order: z.number().int().min(0).max(99).optional(),
    })).max(MAX_ROSTER),
  }).parse(req.body);
  const teamId = String(req.params.id);
  await tx(async (c) => {
    await assertManager(c, teamId, req.user!);
    for (const p of b.players) {
      const { rowCount } = await c.query(
        `UPDATE players SET position = COALESCE($3, position), starter = COALESCE($4, starter),
                line_order = CASE
                  WHEN $5::int IS NOT NULL THEN $5
                  WHEN COALESCE($3, position) <> position OR COALESCE($4, starter) <> starter THEN NULL
                  ELSE line_order END
          WHERE id = $2 AND team_id = $1`, [teamId, p.id, p.position ?? null, p.starter ?? null, p.order ?? null]);
      if (!rowCount) throw new HttpError(404, 'Igrač ne postoji u toj ekipi.');
    }
  });
  const { leagueId } = z.object({ leagueId: z.string().uuid().optional() }).parse(req.query);
  const roster = (await pool.query(SELECT_PLAYERS, [teamId])).rows;
  const { rules } = await formatFor(teamId, leagueId);
  res.json({
    players: roster.map(shape),
    formation: computeFormation(roster.map((p) => ({ position: p.position, starter: p.starter })), rules),
  });
}));
