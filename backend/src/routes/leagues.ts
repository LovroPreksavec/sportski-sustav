import { Router } from 'express';
import { z } from 'zod';
import { pool, tx, type Queryable } from '../db.js';
import { HttpError, wrap } from '../lib/errors.js';
import { requireAuth, requireRole } from '../lib/auth.js';
import { roundRobin } from '../lib/fixtures.js';
import { computeStandings } from '../lib/standings.js';
import { autoSchedule, findConflicts, scheduleMatch } from '../lib/scheduling.js';
import { matchDetails, notifyMatchScheduled } from '../lib/notify.js';

export const teams = Router();
teams.use(requireAuth);

teams.get('/', wrap(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT t.id, t.name, t.captain_id, u.name AS captain_name,
            (SELECT count(*) FROM players p WHERE p.team_id = t.id)::int AS player_count
       FROM teams t LEFT JOIN users u ON u.id = t.captain_id ORDER BY t.name`);
  res.json(rows);
}));
teams.post('/', requireRole('organizer'), wrap(async (req, res) => {
  const b = z.object({ name: z.string().min(2).max(80), captainId: z.string().uuid().nullish() }).parse(req.body);
  const { rows } = await pool.query('INSERT INTO teams(name, captain_id) VALUES ($1,$2) RETURNING *', [b.name, b.captainId ?? null]);
  res.status(201).json(rows[0]);
}));
teams.patch('/:id', requireRole('organizer'), wrap(async (req, res) => {
  const b = z.object({ name: z.string().min(2).max(80).optional(), captainId: z.string().uuid().nullable().optional() }).parse(req.body);
  const { rows } = await pool.query(
    `UPDATE teams SET name = COALESCE($2, name), captain_id = CASE WHEN $4 THEN $3 ELSE captain_id END WHERE id = $1 RETURNING *`,
    [req.params.id, b.name ?? null, b.captainId ?? null, 'captainId' in b]);
  if (!rows[0]) throw new HttpError(404, 'Ekipa ne postoji.');
  res.json(rows[0]);
}));
teams.delete('/:id', requireRole('organizer'), wrap(async (req, res) => {
  await pool.query('DELETE FROM teams WHERE id = $1', [req.params.id]);
  res.status(204).end();
}));

export const leagues = Router();
leagues.use(requireAuth);

/** Postavke kotizacije. Kotizacija je opcionalna – bez nje se liga ponaša kao i dosad. */
/** Format ekipe: koliko igrača je u polju i igra li se s vratarom (10+1, 5+1, 5+0…). */
const formatSettings = z.object({
  outfieldPlayers: z.number().int().min(1).max(10).default(10),
  hasGoalkeeper: z.boolean().default(true),
});

const feeSettings = z.object({
  feeEnabled: z.boolean().default(false),
  feeAmount: z.number().min(0).max(1_000_000).default(0),
  feeCurrency: z.string().min(1).max(8).default('EUR'),
  feeNote: z.string().max(300).nullish(),
});

/**
 * Sezona i ciklus natjecanja.
 *
 * Turniri se ponavljaju svake godine: svako izdanje je zasebna liga, a izdanja istog turnira
 * vezana su na isti ciklus (`seriesName`/`seriesId`) i razlikuju se sezonom. Tek tako se
 * statistika igrača može prikazati kroz godine, a prošlogodišnji turnir razlikovati od novog.
 */
const seasonSettings = z.object({
  seriesId: z.string().uuid().nullish(),
  seriesName: z.string().min(2).max(100).nullish(),
  season: z.number().int().min(1900).max(2200).default(new Date().getFullYear()),
  seasonLabel: z.string().max(20).nullish(),       // npr. "2026/27" za natjecanja preko prijelaza godine
  trackAssists: z.boolean().default(true),
});

/** Ciklus po imenu: postojeći se pronađe, novi nastaje. Bez imena i id-a liga nije ni u jednom ciklusu. */
async function resolveSeries(c: Queryable, b: { seriesId?: string | null; seriesName?: string | null }) {
  if (b.seriesId) {
    const { rows } = await c.query('SELECT id FROM league_series WHERE id = $1', [b.seriesId]);
    if (!rows[0]) throw new HttpError(404, 'Taj ciklus natjecanja ne postoji.');
    return b.seriesId;
  }
  const name = b.seriesName?.trim();
  if (!name) return null;
  const { rows } = await c.query(
    `INSERT INTO league_series(name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id`, [name]);
  return rows[0].id as string;
}

/** Jedinstven par (ciklus, sezona) – dva izdanja istog turnira u istoj godini nemaju smisla. */
const seasonTaken = (e: unknown) => (e as { constraint?: string }).constraint === 'leagues_series_season_idx';

/** Ciklusi natjecanja s njihovim izdanjima po sezonama. */
export const series = Router();
series.use(requireAuth);

series.get('/', wrap(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT s.id, s.name,
            COALESCE(json_agg(json_build_object(
              'id', l.id, 'name', l.name, 'season', l.season, 'seasonLabel', l.season_label, 'status', l.status
            ) ORDER BY l.season DESC) FILTER (WHERE l.id IS NOT NULL), '[]') AS editions
       FROM league_series s LEFT JOIN leagues l ON l.series_id = s.id
      GROUP BY s.id, s.name ORDER BY s.name`);
  res.json(rows);
}));

export const matchSelect = `
  SELECT m.id, m.league_id, m.round, m.home_team_id, h.name AS home_name, m.away_team_id, a.name AS away_name,
         m.venue_id, v.name AS venue_name, v.active AS venue_active, m.referee_id, r.name AS referee_name,
         m.starts_at, m.ends_at, m.status, m.home_score, m.away_score,
         l.name AS league_name, l.season, l.season_label, l.track_assists
    FROM matches m
    JOIN leagues l ON l.id = m.league_id
    JOIN teams h ON h.id = m.home_team_id
    JOIN teams a ON a.id = m.away_team_id
    LEFT JOIN venues v ON v.id = m.venue_id
    LEFT JOIN users r ON r.id = m.referee_id`;

leagues.get('/', wrap(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT l.*, s.name AS series_name,
            (SELECT count(*) FROM league_teams lt WHERE lt.league_id = l.id)::int AS team_count,
            (SELECT count(*) FROM matches m WHERE m.league_id = l.id)::int AS match_count
       FROM leagues l LEFT JOIN league_series s ON s.id = l.series_id
      ORDER BY l.season DESC, l.created_at DESC`);
  res.json(rows);
}));

leagues.post('/', requireRole('organizer'), wrap(async (req, res) => {
  const b = z.object({
    name: z.string().min(2).max(100), sport: z.string().max(40).default('nogomet'),
    pointsWin: z.number().int().min(0).max(10).default(3),
    pointsDraw: z.number().int().min(0).max(10).default(1),
    pointsLoss: z.number().int().min(0).max(10).default(0),
    rounds: z.union([z.literal(1), z.literal(2)]).default(1),
  }).merge(feeSettings).merge(formatSettings).merge(seasonSettings).parse(req.body);
  const row = await tx(async (c) => {
    const seriesId = await resolveSeries(c, b);
    const { rows } = await c.query(
      `INSERT INTO leagues(name, sport, points_win, points_draw, points_loss, rounds,
                           fee_enabled, fee_amount, fee_currency, fee_note, outfield_players, has_goalkeeper,
                           series_id, season, season_label, track_assists)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
      [b.name, b.sport, b.pointsWin, b.pointsDraw, b.pointsLoss, b.rounds,
       b.feeEnabled, b.feeEnabled ? b.feeAmount : 0, b.feeCurrency, b.feeNote ?? null,
       b.outfieldPlayers, b.hasGoalkeeper,
       seriesId, b.season, b.seasonLabel?.trim() || null, b.trackAssists]);
    return rows[0];
  }).catch((e) => {
    if (seasonTaken(e)) throw new HttpError(409, 'Taj turnir već ima izdanje za tu sezonu.', 'SEASON_TAKEN');
    throw e;
  });
  res.status(201).json(row);
}));

leagues.get('/:id', wrap(async (req, res) => {
  const l = (await pool.query(
    `SELECT l.*, s.name AS series_name,
            (SELECT count(*) FROM matches m WHERE m.league_id = l.id)::int AS match_count
       FROM leagues l LEFT JOIN league_series s ON s.id = l.series_id WHERE l.id = $1`, [req.params.id])).rows[0];
  if (!l) throw new HttpError(404, 'Liga ne postoji.');
  const t = await pool.query(
    `SELECT t.id, t.name FROM league_teams lt JOIN teams t ON t.id = lt.team_id WHERE lt.league_id = $1 ORDER BY t.name`, [l.id]);
  // Ostala izdanja istog turnira – iz njih se prelazi na prošlogodišnju tablicu i statistiku.
  const editions = l.series_id ? (await pool.query(
    `SELECT id, name, season, season_label, status FROM leagues WHERE series_id = $1 ORDER BY season DESC`, [l.series_id])).rows : [];
  res.json({ ...l, team_count: t.rows.length, teams: t.rows, editions });
}));

// Pravila bodovanja se mogu mijenjati i naknadno – tablica se uvijek računa iz odigranih utakmica.
leagues.put('/:id/rules', requireRole('organizer'), wrap(async (req, res) => {
  const b = z.object({
    name: z.string().min(2).max(100).optional(),
    pointsWin: z.number().int().min(0).max(10), pointsDraw: z.number().int().min(0).max(10), pointsLoss: z.number().int().min(0).max(10),
  }).parse(req.body);
  const { rows } = await pool.query(
    `UPDATE leagues SET points_win=$2, points_draw=$3, points_loss=$4, name = COALESCE($5, name) WHERE id=$1 RETURNING *`,
    [req.params.id, b.pointsWin, b.pointsDraw, b.pointsLoss, b.name ?? null]);
  if (!rows[0]) throw new HttpError(404, 'Liga ne postoji.');
  res.json(rows[0]);
}));

/** Format ekipe (npr. 10+1 ili 5+1) – iz njega se računa je li formacija ekipe potpuna. */
leagues.put('/:id/format', requireRole('organizer'), wrap(async (req, res) => {
  const b = formatSettings.parse(req.body);
  const { rows } = await pool.query(
    'UPDATE leagues SET outfield_players = $2, has_goalkeeper = $3 WHERE id = $1 RETURNING *',
    [req.params.id, b.outfieldPlayers, b.hasGoalkeeper]);
  if (!rows[0]) throw new HttpError(404, 'Liga ne postoji.');
  res.json(rows[0]);
}));

/**
 * Sezona i ciklus natjecanja. Postojeća liga se ovime uvrsti među izdanja nekog turnira,
 * pa se statistika igrača iz ranijih godina veže uz ovogodišnju.
 */
leagues.put('/:id/season', requireRole('organizer'), wrap(async (req, res) => {
  const b = seasonSettings.parse(req.body);
  const row = await tx(async (c) => {
    const seriesId = await resolveSeries(c, b);
    const { rows } = await c.query(
      `UPDATE leagues SET series_id = $2, season = $3, season_label = $4, track_assists = $5 WHERE id = $1 RETURNING *`,
      [req.params.id, seriesId, b.season, b.seasonLabel?.trim() || null, b.trackAssists]);
    if (!rows[0]) throw new HttpError(404, 'Liga ne postoji.');
    return rows[0];
  }).catch((e) => {
    if (seasonTaken(e)) throw new HttpError(409, 'Taj turnir već ima izdanje za tu sezonu.', 'SEASON_TAKEN');
    throw e;
  });
  res.json(row);
}));

leagues.delete('/:id', requireRole('organizer'), wrap(async (req, res) => {
  await pool.query('DELETE FROM leagues WHERE id = $1', [req.params.id]);
  res.status(204).end();
}));

leagues.put('/:id/teams', requireRole('organizer'), wrap(async (req, res) => {
  const { teamIds } = z.object({ teamIds: z.array(z.string().uuid()).max(64) }).parse(req.body);
  await tx(async (c) => {
    const started = await c.query(`SELECT 1 FROM matches WHERE league_id = $1 LIMIT 1`, [req.params.id]);
    if (started.rowCount) throw new HttpError(409, 'Raspored je već generiran. Obrišite utakmice prije promjene ekipa.');
    // Briše samo maknute ekipe, pa evidentirane kotizacije onih koje ostaju ne nestaju.
    await c.query('DELETE FROM league_teams WHERE league_id = $1 AND team_id <> ALL($2::uuid[])', [req.params.id, teamIds]);
    for (const id of teamIds) {
      await c.query('INSERT INTO league_teams(league_id, team_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.params.id, id]);
    }
  });
  res.status(204).end();
}));

/** Automatsko generiranje parova (round-robin). */
leagues.post('/:id/generate', requireRole('organizer'), wrap(async (req, res) => {
  const count = await tx(async (c) => {
    const l = (await c.query('SELECT rounds FROM leagues WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
    if (!l) throw new HttpError(404, 'Liga ne postoji.');
    if ((await c.query('SELECT 1 FROM matches WHERE league_id = $1 LIMIT 1', [req.params.id])).rowCount) {
      throw new HttpError(409, 'Raspored je već generiran.');
    }
    const ids = (await c.query('SELECT team_id FROM league_teams WHERE league_id = $1', [req.params.id])).rows.map((r) => r.team_id);
    if (ids.length < 2) throw new HttpError(400, 'Liga treba najmanje 2 ekipe.');
    const pairs = roundRobin(ids, l.rounds);
    for (const p of pairs) {
      await c.query('INSERT INTO matches(league_id, round, home_team_id, away_team_id) VALUES ($1,$2,$3,$4)',
        [req.params.id, p.round, p.home, p.away]);
    }
    await c.query(`UPDATE leagues SET status = 'active' WHERE id = $1`, [req.params.id]);
    return pairs.length;
  });
  res.status(201).json({ matches: count });
}));

leagues.delete('/:id/matches', requireRole('organizer'), wrap(async (req, res) => {
  await tx(async (c) => {
    await c.query('DELETE FROM bookings WHERE match_id IN (SELECT id FROM matches WHERE league_id = $1)', [req.params.id]);
    await c.query('DELETE FROM matches WHERE league_id = $1', [req.params.id]);
    await c.query(`UPDATE leagues SET status = 'draft' WHERE id = $1`, [req.params.id]);
  });
  res.status(204).end();
}));

leagues.post('/:id/autoschedule', requireRole('organizer'), wrap(async (req, res) => {
  const b = z.object({
    venueIds: z.array(z.string().uuid()).min(1),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    dailyStart: z.string().regex(/^\d{2}:\d{2}$/).default('17:00'),
    dailyEnd: z.string().regex(/^\d{2}:\d{2}$/).default('21:00'),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).default([1, 2, 3, 4, 5]),
    slotMinutes: z.number().int().min(15).max(240).default(90),
    gapMinutes: z.number().int().min(0).max(120).default(15),
    timeZone: z.string().default('Europe/Zagreb'),
    maxDays: z.number().int().min(1).max(365).default(120),
  }).parse(req.body);
  const result = await tx((c) => autoSchedule(c, String(req.params.id), { ...b, actorId: req.user!.id }));
  res.json({ scheduled: result.scheduled, unscheduled: result.unscheduled });
  // Javi sudionicima da je termin određen (nakon odgovora; greška ne smije srušiti raspoređivanje).
  for (const id of result.matchIds) notifyMatchScheduled(id, null).catch((e) => console.warn('Obavijest:', e));
}));

leagues.get('/:id/matches', wrap(async (req, res) => {
  const { rows } = await pool.query(`${matchSelect} WHERE m.league_id = $1 ORDER BY m.round, m.starts_at NULLS LAST, h.name`, [req.params.id]);
  res.json(rows);
}));

leagues.get('/:id/standings', wrap(async (req, res) => {
  const l = (await pool.query('SELECT * FROM leagues WHERE id = $1', [req.params.id])).rows[0];
  if (!l) throw new HttpError(404, 'Liga ne postoji.');
  const t = await pool.query(
    `SELECT t.id, t.name FROM league_teams lt JOIN teams t ON t.id = lt.team_id WHERE lt.league_id = $1`, [l.id]);
  const m = await pool.query(
    `SELECT home_team_id, away_team_id, home_score, away_score FROM matches WHERE league_id = $1 AND status = 'finished'`, [l.id]);
  res.json(computeStandings(t.rows, m.rows, l));
}));

/** Što treba pažnju: neraspoređene, kasne i utakmice na neaktivnim terenima. */
leagues.get('/:id/issues', wrap(async (req, res) => {
  const { rows } = await pool.query(
    `${matchSelect} WHERE m.league_id = $1 AND m.status <> 'finished' AND (
        m.starts_at IS NULL
        OR m.ends_at < now()
        OR (m.venue_id IS NOT NULL AND NOT v.active))
      ORDER BY m.round`, [req.params.id]);
  res.json(rows.map((m) => ({
    match: m,
    issue: m.starts_at === null ? 'unscheduled' : m.venue_active === false ? 'venue_inactive' : 'overdue',
  })));
}));

// --- Kotizacija (opcionalno) ---

/** Uključivanje/isključivanje i iznos kotizacije. Isključivanje čuva već evidentirane uplate. */
leagues.put('/:id/fee', requireRole('organizer'), wrap(async (req, res) => {
  const b = feeSettings.parse(req.body);
  const { rows } = await pool.query(
    `UPDATE leagues SET fee_enabled = $2, fee_amount = $3, fee_currency = $4, fee_note = $5
      WHERE id = $1 RETURNING *`,
    [req.params.id, b.feeEnabled, b.feeAmount, b.feeCurrency, b.feeNote ?? null]);
  if (!rows[0]) throw new HttpError(404, 'Liga ne postoji.');
  res.json(rows[0]);
}));

/** Pregled uplata po ekipama + zbroj. Vidi ga organizator. */
leagues.get('/:id/fees', requireRole('organizer'), wrap(async (req, res) => {
  const l = (await pool.query(
    'SELECT fee_enabled, fee_amount::float8 AS fee_amount, fee_currency, fee_note FROM leagues WHERE id = $1',
    [req.params.id])).rows[0];
  if (!l) throw new HttpError(404, 'Liga ne postoji.');
  const { rows } = await pool.query(
    `SELECT t.id AS team_id, t.name, lt.fee_paid::float8 AS fee_paid, lt.fee_paid_at, lt.fee_note
       FROM league_teams lt JOIN teams t ON t.id = lt.team_id
      WHERE lt.league_id = $1 ORDER BY t.name`, [req.params.id]);
  const expected = l.fee_enabled ? l.fee_amount * rows.length : 0;
  const collected = rows.reduce((sum, r) => sum + r.fee_paid, 0);
  res.json({
    feeEnabled: l.fee_enabled, feeAmount: l.fee_amount, feeCurrency: l.fee_currency, feeNote: l.fee_note,
    teams: rows.map((r) => ({
      teamId: r.team_id, name: r.name, paid: r.fee_paid, paidAt: r.fee_paid_at, note: r.fee_note,
      status: !l.fee_enabled ? 'n/a' : r.fee_paid >= l.fee_amount && l.fee_amount > 0 ? 'paid' : r.fee_paid > 0 ? 'partial' : 'unpaid',
    })),
    summary: { expected, collected, outstanding: Math.max(expected - collected, 0), teamCount: rows.length },
  });
}));

/** Evidentiranje uplate jedne ekipe. */
leagues.put('/:id/fees/:teamId', requireRole('organizer'), wrap(async (req, res) => {
  const b = z.object({ paid: z.number().min(0).max(1_000_000), note: z.string().max(300).nullish() }).parse(req.body);
  const { rows } = await pool.query(
    `UPDATE league_teams SET fee_paid = $3::numeric, fee_paid_at = CASE WHEN $3::numeric > 0 THEN now() ELSE NULL END, fee_note = $4
      WHERE league_id = $1 AND team_id = $2
      RETURNING team_id, fee_paid::float8 AS fee_paid, fee_paid_at, fee_note`,
    [req.params.id, req.params.teamId, b.paid, b.note ?? null]);
  if (!rows[0]) throw new HttpError(404, 'Ekipa nije u ovoj ligi.');
  res.json(rows[0]);
}));

// --- Utakmice ---
export const matches = Router();
matches.use(requireAuth);

matches.get('/', wrap(async (req, res) => {
  const q = z.object({ mine: z.enum(['true', 'false']).optional(), upcoming: z.enum(['true', 'false']).optional() }).parse(req.query);
  const u = req.user!;
  const { rows } = await pool.query(
    `${matchSelect}
      WHERE ($1::text <> 'true' OR m.referee_id = $2
             OR m.home_team_id IN (SELECT id FROM teams WHERE captain_id = $2)
             OR m.away_team_id IN (SELECT id FROM teams WHERE captain_id = $2))
        AND ($3::text <> 'true' OR m.status <> 'finished')
      ORDER BY m.starts_at NULLS LAST LIMIT 300`, [q.mine ?? 'false', u.id, q.upcoming ?? 'false']);
  res.json(rows);
}));

matches.post('/:id/check-slot', requireRole('organizer'), wrap(async (req, res) => {
  const b = z.object({ venueId: z.string().uuid(), startsAt: z.string().datetime(), endsAt: z.string().datetime(), refereeId: z.string().uuid().nullish() }).parse(req.body);
  const m = (await pool.query('SELECT home_team_id, away_team_id FROM matches WHERE id = $1', [req.params.id])).rows[0];
  if (!m) throw new HttpError(404, 'Utakmica ne postoji.');
  res.json(await findConflicts(pool, {
    venueId: b.venueId, start: new Date(b.startsAt), end: new Date(b.endsAt),
    teamIds: [m.home_team_id, m.away_team_id], refereeId: b.refereeId, excludeMatchId: String(req.params.id),
  }));
}));

matches.put('/:id/schedule', requireRole('organizer'), wrap(async (req, res) => {
  const b = z.object({
    venueId: z.string().uuid(), startsAt: z.string().datetime(), endsAt: z.string().datetime(), refereeId: z.string().uuid().nullish(),
  }).parse(req.body);
  const before = await matchDetails(String(req.params.id));
  await tx((c) => scheduleMatch(c, {
    matchId: String(req.params.id), venueId: b.venueId, startsAt: new Date(b.startsAt), endsAt: new Date(b.endsAt),
    refereeId: b.refereeId, actorId: req.user!.id,
  }));
  const { rows } = await pool.query(`${matchSelect} WHERE m.id = $1`, [req.params.id]);
  res.json(rows[0]);
  // Promjena termina/terena -> email (stiže i izvan aplikacije) + push.
  const prev = before?.startsAt ? { startsAt: before.startsAt, venueName: before.venueName } : null;
  notifyMatchScheduled(String(req.params.id), prev).catch((e) => console.warn('Obavijest:', e));
}));

matches.put('/:id/referee', requireRole('organizer'), wrap(async (req, res) => {
  const { refereeId } = z.object({ refereeId: z.string().uuid().nullable() }).parse(req.body);
  await pool.query('UPDATE matches SET referee_id = $2 WHERE id = $1', [req.params.id, refereeId]);
  const { rows } = await pool.query(`${matchSelect} WHERE m.id = $1`, [req.params.id]);
  res.json(rows[0]);
}));
