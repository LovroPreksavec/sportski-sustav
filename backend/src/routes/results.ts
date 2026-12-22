import { Router } from 'express';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { pool, tx } from '../db.js';
import { HttpError, wrap } from '../lib/errors.js';
import { requireAuth, type AuthUser } from '../lib/auth.js';
import { pushToUsers } from '../lib/notify.js';
import { advanceWinners, maybeSeedKnockout } from '../lib/tournament.js';

export const results = Router();
// Rezultat unosi sudac utakmice ili voditelj natjecanja; provjera je u applyResult,
// jer tek ondje znamo čije je natjecanje.
const resultEntry = [requireAuth];

const opSchema = z.object({
  opId: z.string().min(8).max(100),                // jedinstven id operacije generiran na uređaju
  matchId: z.string().uuid(),
  homeScore: z.number().int().min(0).max(999),
  awayScore: z.number().int().min(0).max(999),
  status: z.enum(['live', 'finished']),
  recordedAt: z.string().datetime(),               // kad je rezultat unesen na uređaju (može biti offline)
});
export type ResultOp = z.infer<typeof opSchema>;
export type OpOutcome = 'applied' | 'duplicate' | 'stale';

/**
 * Primjena jednog unosa rezultata. Pravila sinkronizacije:
 *  - idempotentno: isti opId se nikad ne primjenjuje dvaput (ponovni pokušaj nakon prekida mreže je siguran);
 *  - last-write-wins po vremenu unosa na uređaju (recordedAt): stariji unos ne briše noviji;
 *  - odigrana utakmica može se ispraviti samo od voditelja natjecanja.
 */
export async function applyResult(c: PoolClient, user: AuthUser, op: ResultOp): Promise<{ outcome: OpOutcome; teamIds?: string[] }> {
  const first = await c.query(
    'INSERT INTO processed_ops(op_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING op_id', [op.opId, user.id]);
  if (!first.rowCount) return { outcome: 'duplicate' };

  const m = (await c.query(
    `SELECT m.referee_id, m.status, m.result_at, m.home_team_id, m.away_team_id, m.league_id, m.phase,
            l.owner_id
       FROM matches m JOIN leagues l ON l.id = m.league_id
      WHERE m.id = $1 FOR UPDATE OF m`, [op.matchId])).rows[0];
  if (!m) throw new HttpError(404, 'Utakmica ne postoji.');
  // Voditelj natjecanja je globalni organizator ili vlasnik tog turnira.
  const isManager = user.role === 'organizer' || (!!m.owner_id && m.owner_id === user.id);
  if (!isManager && m.referee_id !== user.id) throw new HttpError(403, 'Niste dodijeljeni kao sudac ove utakmice.');
  if (m.status === 'finished' && !isManager) {
    // Završen rezultat ne mijenja se naknadno sudačkim unosom (npr. kasno sinkronizirani stariji unos).
    return { outcome: 'stale' };
  }
  const at = new Date(op.recordedAt);
  if (m.result_at && at < new Date(m.result_at)) return { outcome: 'stale' };

  await c.query(
    `UPDATE matches SET home_score = $2, away_score = $3, status = $4, result_at = $5 WHERE id = $1`,
    [op.matchId, op.homeScore, op.awayScore, op.status, at]);

  if (op.status === 'finished') {
    // Eliminacija: pobjednik ide u sljedeće kolo. Kombinirani format: kad ligaška faza završi,
    // eliminacija se popuni iz tablice.
    await advanceWinners(c, op.matchId);
    if (m.phase === 'league') await maybeSeedKnockout(c, m.league_id);
  }
  return { outcome: 'applied', teamIds: op.status === 'finished' ? [m.home_team_id, m.away_team_id] : undefined };
}

async function notifyFinished(matchId: string, teamIds: string[]) {
  const { rows } = await pool.query(
    `SELECT COALESCE(h.name, 'nepoznata ekipa') AS h, COALESCE(a.name, 'nepoznata ekipa') AS a,
            m.home_score, m.away_score,
            (SELECT array_agg(captain_id) FROM teams WHERE id = ANY($2) AND captain_id IS NOT NULL) AS captains
       FROM matches m
       LEFT JOIN teams h ON h.id = m.home_team_id
       LEFT JOIN teams a ON a.id = m.away_team_id
      WHERE m.id = $1`,
    [matchId, teamIds]);
  const r = rows[0];
  if (r?.captains?.length) await pushToUsers(r.captains, 'Konačni rezultat', `${r.h} ${r.home_score} : ${r.away_score} ${r.a}`, { type: 'result', matchId });
}

results.post('/matches/:id/result', ...resultEntry, wrap(async (req, res) => {
  const op = opSchema.parse({ ...req.body, matchId: req.params.id });
  const r = await tx((c) => applyResult(c, req.user!, op));
  const { rows } = await pool.query('SELECT id, status, home_score, away_score FROM matches WHERE id = $1', [op.matchId]);
  res.json({ outcome: r.outcome, match: rows[0] });
  if (r.teamIds) notifyFinished(op.matchId, r.teamIds).catch(() => undefined);
}));

/** Skupna sinkronizacija offline reda čekanja. Svaka operacija ima svoj ishod, jedna greška ne blokira ostale. */
results.post('/sync/results', ...resultEntry, wrap(async (req, res) => {
  const { ops } = z.object({ ops: z.array(z.unknown()).max(200) }).parse(req.body);
  const out: { opId?: string; outcome: OpOutcome | 'error'; error?: string }[] = [];
  const toNotify: [string, string[]][] = [];
  for (const raw of ops) {
    const parsed = opSchema.safeParse(raw);
    if (!parsed.success) { out.push({ outcome: 'error', error: 'Neispravan unos.' }); continue; }
    const op = parsed.data;
    try {
      const r = await tx((c) => applyResult(c, req.user!, op));
      out.push({ opId: op.opId, outcome: r.outcome });
      if (r.teamIds) toNotify.push([op.matchId, r.teamIds]);
    } catch (e) {
      // 4xx greške (npr. nema ovlasti) su trajne: klijent ih smije odbaciti iz reda.
      out.push({ opId: op.opId, outcome: 'error', error: e instanceof HttpError ? e.message : 'Greška na poslužitelju.' });
    }
  }
  res.json({ results: out });
  for (const [id, teamIds] of toNotify) notifyFinished(id, teamIds).catch(() => undefined);
}));
