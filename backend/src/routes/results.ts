import { Router } from 'express';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { pool, tx } from '../db.js';
import { HttpError, wrap } from '../lib/errors.js';
import { requireAuth, type AuthUser } from '../lib/auth.js';
import { randomUUID } from 'node:crypto';
import { notifyFreedSlot, notifyUsers } from '../lib/notify.js';
import { advanceWinners, maybeSeedKnockout } from '../lib/tournament.js';
import { recordFinish, recordHalf, recordKickoff, type FreedSlot, type Half } from '../lib/match-clock.js';
import { scoreFromEvents } from '../lib/events.js';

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
export async function applyResult(c: PoolClient, user: AuthUser, op: ResultOp): Promise<{ outcome: OpOutcome; teamIds?: string[]; freed?: FreedSlot | null }> {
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

  // Prvi unos "uživo" je ujedno početak utakmice; vraćanje u "uživo" briše zabilježeni kraj.
  await c.query(
    `UPDATE matches SET home_score = $2, away_score = $3, status = $4, result_at = $5,
            kickoff_at = CASE WHEN $4 = 'live' THEN COALESCE(kickoff_at, $5) ELSE kickoff_at END,
            finished_at = CASE WHEN $4 = 'finished' THEN finished_at END
      WHERE id = $1`,
    [op.matchId, op.homeScore, op.awayScore, op.status, at]);

  let freed: FreedSlot | null = null;
  if (op.status === 'finished') {
    // Stvarni kraj (s nadoknadom) = trenutak unosa konačnog rezultata; termin se svede na stvarno trajanje.
    freed = await recordFinish(c, op.matchId, at);
    // Eliminacija: pobjednik ide u sljedeće kolo. Kombinirani format: kad ligaška faza završi,
    // eliminacija se popuni iz tablice.
    await advanceWinners(c, op.matchId);
    if (m.phase === 'league') await maybeSeedKnockout(c, m.league_id);
  }
  return { outcome: 'applied', teamIds: op.status === 'finished' ? [m.home_team_id, m.away_team_id] : undefined, freed };
}

/** Rezultat utakmice smije upisivati voditelj natjecanja ili dodijeljeni sudac. */
async function assertCanScore(c: PoolClient, user: AuthUser, matchId: string) {
  const m = (await c.query(
    'SELECT m.referee_id, l.owner_id FROM matches m JOIN leagues l ON l.id = m.league_id WHERE m.id = $1', [matchId])).rows[0];
  if (!m) throw new HttpError(404, 'Utakmica ne postoji.');
  const isManager = user.role === 'organizer' || (!!m.owner_id && m.owner_id === user.id);
  if (!isManager && m.referee_id !== user.id) throw new HttpError(403, 'Niste dodijeljeni kao sudac ove utakmice.');
}

/** Nakon unosa: obavijesti kapetane o konačnom rezultatu i one koji prate teren koji se ranije oslobodio. */
function afterResult(matchId: string, r: { teamIds?: string[]; freed?: FreedSlot | null }) {
  if (r.teamIds) notifyFinished(matchId, r.teamIds).catch(() => undefined);
  if (r.freed) notifyFreedSlot(r.freed.venueId, r.freed.during).catch((e) => console.warn('Obavijest:', e));
}

async function notifyFinished(matchId: string, teamIds: string[]) {
  const { rows } = await pool.query(
    `SELECT COALESCE(h.name, 'nepoznata ekipa') AS h, COALESCE(a.name, 'nepoznata ekipa') AS a,
            m.home_score, m.away_score, m.league_id,
            (SELECT array_agg(captain_id) FROM teams WHERE id = ANY($2) AND captain_id IS NOT NULL) AS captains
       FROM matches m
       LEFT JOIN teams h ON h.id = m.home_team_id
       LEFT JOIN teams a ON a.id = m.away_team_id
      WHERE m.id = $1`,
    [matchId, teamIds]);
  const r = rows[0];
  if (r?.captains?.length) {
    await notifyUsers(r.captains, {
      kind: 'result', title: 'Konačni rezultat', body: `${r.h} ${r.home_score} : ${r.away_score} ${r.a}`,
      link: `/lige/${r.league_id}`, data: { matchId },
    });
  }
}

results.post('/matches/:id/result', ...resultEntry, wrap(async (req, res) => {
  const op = opSchema.parse({ ...req.body, matchId: req.params.id });
  const r = await tx((c) => applyResult(c, req.user!, op));
  const { rows } = await pool.query('SELECT id, status, home_score, away_score FROM matches WHERE id = $1', [op.matchId]);
  res.json({ outcome: r.outcome, match: rows[0] });
  afterResult(op.matchId, r);
}));

const MATCH_STATE = `SELECT id, status, home_score, away_score, starts_at, ends_at, kickoff_at, halftime_at, second_half_at, finished_at
                       FROM matches WHERE id = $1`;

/**
 * Početak utakmice: utakmica ide "uživo" (0 : 0) i pamti se stvarni početak.
 * Vrijeme se smije upisati ručno – unatrag, ako se gumb nije stisnuo na vrijeme, ili unaprijed
 * kao najavljeni početak (utakmica tada čeka zakazana i sama krene u to vrijeme).
 */
results.post('/matches/:id/start', ...resultEntry, wrap(async (req, res) => {
  const { at } = z.object({ at: z.string().datetime().optional() }).parse(req.body ?? {});
  const matchId = z.string().uuid().parse(req.params.id);
  await tx(async (c) => {
    await assertCanScore(c, req.user!, matchId);
    await recordKickoff(c, matchId, at ? new Date(at) : new Date());
  });
  res.json((await pool.query(MATCH_STATE, [matchId])).rows[0]);
}));

/** Kraj prvog poluvremena i početak drugog: sada ili upisano vrijeme. */
for (const [path, half] of [['halftime', 'halftime'], ['second-half', 'second_half']] as [string, Half][]) {
  results.post(`/matches/:id/${path}`, ...resultEntry, wrap(async (req, res) => {
    const { at } = z.object({ at: z.string().datetime().optional() }).parse(req.body ?? {});
    const matchId = z.string().uuid().parse(req.params.id);
    await tx(async (c) => {
      await assertCanScore(c, req.user!, matchId);
      await recordHalf(c, matchId, half, at ? new Date(at) : new Date());
    });
    res.json((await pool.query(MATCH_STATE, [matchId])).rows[0]);
  }));
}

/**
 * Završetak utakmice: konačni rezultat ulazi u tablicu, a kraj (s nadoknadom) je trenutak kad je
 * gumb stisnut. Rezultat se može poslati; inače ostaje upisani, odnosno onaj iz zabilježenih golova.
 */
results.post('/matches/:id/finish', ...resultEntry, wrap(async (req, res) => {
  const b = z.object({
    homeScore: z.number().int().min(0).max(999).optional(),
    awayScore: z.number().int().min(0).max(999).optional(),
  }).parse(req.body ?? {});
  if ((b.homeScore === undefined) !== (b.awayScore === undefined)) throw new HttpError(400, 'Upišite rezultat za obje ekipe.');
  const matchId = z.string().uuid().parse(req.params.id);

  const r = await tx(async (c) => {
    await assertCanScore(c, req.user!, matchId);
    const m = (await c.query(
      'SELECT status, home_team_id, away_team_id, home_score, away_score FROM matches WHERE id = $1 FOR UPDATE', [matchId])).rows[0];
    if (m.status === 'finished') throw new HttpError(409, 'Utakmica je već završena.', 'MATCH_FINISHED');
    if (!m.home_team_id || !m.away_team_id) throw new HttpError(409, 'Ekipe se znaju tek kad prethodno kolo završi.', 'TEAMS_UNKNOWN');
    let score = b.homeScore !== undefined ? { home: b.homeScore, away: b.awayScore! } : null;
    if (!score && m.home_score !== null) score = { home: m.home_score, away: m.away_score };
    if (!score) {
      const ev = (await c.query('SELECT team_id FROM match_events WHERE match_id = $1', [matchId])).rows;
      score = scoreFromEvents(ev.map((e) => ({ teamId: e.team_id })), m.home_team_id, m.away_team_id);
    }
    return applyResult(c, req.user!, {
      opId: `finish-${randomUUID()}`, matchId, homeScore: score.home, awayScore: score.away,
      status: 'finished', recordedAt: new Date().toISOString(),
    });
  });
  res.json({ outcome: r.outcome, match: (await pool.query(MATCH_STATE, [matchId])).rows[0] });
  afterResult(matchId, r);
}));

/** Skupna sinkronizacija offline reda čekanja. Svaka operacija ima svoj ishod, jedna greška ne blokira ostale. */
results.post('/sync/results', ...resultEntry, wrap(async (req, res) => {
  const { ops } = z.object({ ops: z.array(z.unknown()).max(200) }).parse(req.body);
  const out: { opId?: string; outcome: OpOutcome | 'error'; error?: string }[] = [];
  const toNotify: [string, Awaited<ReturnType<typeof applyResult>>][] = [];
  for (const raw of ops) {
    const parsed = opSchema.safeParse(raw);
    if (!parsed.success) { out.push({ outcome: 'error', error: 'Neispravan unos.' }); continue; }
    const op = parsed.data;
    try {
      const r = await tx((c) => applyResult(c, req.user!, op));
      out.push({ opId: op.opId, outcome: r.outcome });
      toNotify.push([op.matchId, r]);
    } catch (e) {
      // 4xx greške (npr. nema ovlasti) su trajne: klijent ih smije odbaciti iz reda.
      out.push({ opId: op.opId, outcome: 'error', error: e instanceof HttpError ? e.message : 'Greška na poslužitelju.' });
    }
  }
  res.json({ results: out });
  for (const [id, r] of toNotify) afterResult(id, r);
}));
