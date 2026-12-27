import { Router } from 'express';
import { z } from 'zod';
import { pool, tx, type Queryable } from '../db.js';
import { HttpError, wrap } from '../lib/errors.js';
import { requireAuth, requireRole } from '../lib/auth.js';
import { leagueAccess, matchAccess, requireLeagueManager, VISIBLE_LEAGUES } from '../lib/access.js';
import { autoSchedule, findConflicts, scheduleMatch } from '../lib/scheduling.js';
import { promoteDueKickoffs } from '../lib/match-clock.js';
import { matchDetails, notifyMatchScheduled } from '../lib/notify.js';
import { MAX_APPLICATIONS_PER_LEAGUE } from './applications.js';
import {
  advanceWinners, bracketView, defaultKnockoutTeams, defaultLeagueMatches,
  generateFixtures, leagueStandings, seedKnockout,
} from '../lib/tournament.js';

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
// Svaka ruta pod /leagues/:id prvo provjeri preglednost natjecanja i tko ga vodi (req.league).
leagues.use('/:id', leagueAccess);

/** Postavke kotizacije. Kotizacija je opcionalna – bez nje se liga ponaša kao i dosad. */
/** Format ekipe: koliko igrača je u polju i igra li se s vratarom (10+1, 5+1, 5+0…). */
const formatSettings = z.object({
  outfieldPlayers: z.number().int().min(1).max(10).default(10),
  hasGoalkeeper: z.boolean().default(true),
  /** Uobičajeno trajanje utakmice: za toliko se zauzme teren kad se upiše samo početak. */
  matchMinutes: z.number().int().min(10).max(300).optional(),
});

/**
 * Način igranja turnira.
 *
 *  - `league`   – svatko protiv svakoga, pobjednik je prvi na tablici;
 *  - `knockout` – eliminacija, uz neobaveznu utakmicu za 3. mjesto;
 *  - `hybrid`   – velika ligaška faza iz koje najbolji prelaze u eliminaciju.
 */
const tournamentSettings = z.object({
  format: z.enum(['league', 'knockout', 'hybrid']).default('league'),
  thirdPlace: z.boolean().default(true),
  leagueMatches: z.number().int().min(1).max(30).nullish(),   // kombinirani format: utakmica po ekipi
  knockoutTeams: z.number().int().min(2).max(64).nullish(),   // kombinirani format: koliko ih prolazi dalje
});

/** Preglednost turnira: javno, privatno ili samo preko poveznice. */
const visibilitySettings = z.object({
  visibility: z.enum(['public', 'private', 'link']).default('public'),
});

/** Token za dijeljenje je tajna – vidi ga samo voditelj natjecanja. */
function leagueView<T extends { share_token?: string; visibility?: string }>(l: T, canManage: boolean) {
  const { share_token, ...rest } = l;
  return canManage
    ? { ...rest, share_token, can_manage: true }
    : { ...rest, can_manage: false };
}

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
         m.starts_at, m.ends_at, m.kickoff_at, m.halftime_at, m.second_half_at, m.finished_at, m.status, m.home_score, m.away_score, m.home_pens, m.away_pens,
         m.phase, m.bracket_round, m.slot, m.label, m.home_seed, m.away_seed,
         m.home_source_id, m.away_source_id, m.home_source_role, m.away_source_role,
         l.name AS league_name, l.season, l.season_label, l.track_assists, l.format, l.visibility,
         l.owner_id AS league_owner_id, l.match_minutes
    FROM matches m
    JOIN leagues l ON l.id = m.league_id
    LEFT JOIN teams h ON h.id = m.home_team_id
    LEFT JOIN teams a ON a.id = m.away_team_id
    LEFT JOIN venues v ON v.id = m.venue_id
    LEFT JOIN users r ON r.id = m.referee_id`;

leagues.get('/', wrap(async (req, res) => {
  const u = req.user!;
  const { rows } = await pool.query(
    `SELECT l.*, s.name AS series_name, ow.name AS owner_name,
            (SELECT count(*) FROM league_teams lt WHERE lt.league_id = l.id)::int AS team_count,
            (SELECT count(*) FROM matches m WHERE m.league_id = l.id)::int AS match_count
       FROM leagues l
       LEFT JOIN league_series s ON s.id = l.series_id
       LEFT JOIN users ow ON ow.id = l.owner_id
      WHERE ${VISIBLE_LEAGUES}
      ORDER BY l.season DESC, l.created_at DESC`, [u.id, u.role === 'organizer']);
  // Opis stranice turnira je velik i treba tek na detaljima.
  res.json(rows.map(({ page_md: _page, ...l }) => leagueView(l, u.role === 'organizer' || l.owner_id === u.id)));
}));

/**
 * Turnir može napraviti svaki prijavljeni korisnik i time postaje njegov organizator –
 * ali samo za taj turnir (vidi `lib/access.ts`).
 */
leagues.post('/', wrap(async (req, res) => {
  const b = z.object({
    name: z.string().min(2).max(100), sport: z.string().max(40).default('nogomet'),
    pointsWin: z.number().int().min(0).max(10).default(3),
    pointsDraw: z.number().int().min(0).max(10).default(1),
    pointsLoss: z.number().int().min(0).max(10).default(0),
    rounds: z.union([z.literal(1), z.literal(2)]).default(1),
  }).merge(feeSettings).merge(formatSettings).merge(seasonSettings)
    .merge(tournamentSettings).merge(visibilitySettings).parse(req.body);
  const row = await tx(async (c) => {
    const seriesId = await resolveSeries(c, b);
    const { rows } = await c.query(
      `INSERT INTO leagues(name, sport, points_win, points_draw, points_loss, rounds,
                           fee_enabled, fee_amount, fee_currency, fee_note, outfield_players, has_goalkeeper,
                           series_id, season, season_label, track_assists,
                           owner_id, format, third_place, league_matches, knockout_teams, visibility)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING *`,
      [b.name, b.sport, b.pointsWin, b.pointsDraw, b.pointsLoss, b.rounds,
       b.feeEnabled, b.feeEnabled ? b.feeAmount : 0, b.feeCurrency, b.feeNote ?? null,
       b.outfieldPlayers, b.hasGoalkeeper,
       seriesId, b.season, b.seasonLabel?.trim() || null, b.trackAssists,
       req.user!.id, b.format, b.thirdPlace,
       b.format === 'hybrid' ? b.leagueMatches ?? null : null,
       b.format === 'hybrid' ? b.knockoutTeams ?? null : null,
       b.visibility]);
    return rows[0];
  }).catch((e) => {
    if (seasonTaken(e)) throw new HttpError(409, 'Taj turnir već ima izdanje za tu sezonu.', 'SEASON_TAKEN');
    throw e;
  });
  res.status(201).json(leagueView(row, true));
}));

leagues.get('/:id', wrap(async (req, res) => {
  const u = req.user!;
  const canManage = req.league!.canManage;
  const l = (await pool.query(
    `SELECT l.*, s.name AS series_name, ow.name AS owner_name,
            (SELECT count(*) FROM matches m WHERE m.league_id = l.id)::int AS match_count,
            (SELECT count(*) FROM matches m WHERE m.league_id = l.id AND m.phase = 'league' AND m.status <> 'finished')::int AS league_open
       FROM leagues l
       LEFT JOIN league_series s ON s.id = l.series_id
       LEFT JOIN users ow ON ow.id = l.owner_id
      WHERE l.id = $1`, [req.params.id])).rows[0];
  if (!l) throw new HttpError(404, 'Liga ne postoji.');
  const t = await pool.query(
    `SELECT t.id, t.name FROM league_teams lt JOIN teams t ON t.id = lt.team_id WHERE lt.league_id = $1 ORDER BY t.name`, [l.id]);
  // Ostala izdanja istog turnira – iz njih se prelazi na prošlogodišnju tablicu i statistiku.
  // Privatna izdanja tuđih turnira se ne nude.
  const editions = l.series_id ? (await pool.query(
    `SELECT l.id, l.name, l.season, l.season_label, l.status FROM leagues l
      WHERE l.series_id = $3 AND ${VISIBLE_LEAGUES} ORDER BY l.season DESC`,
    [u.id, u.role === 'organizer', l.series_id])).rows : [];
  // Vlastite prijave na ovo natjecanje: sučelje ne nudi novu dok jedna čeka odluku ili je prihvaćena.
  const mine = (await pool.query(
    `SELECT a.id, a.status, t.name AS team_name FROM team_applications a JOIN teams t ON t.id = a.team_id
      WHERE a.league_id = $1 AND a.applicant_id = $2 ORDER BY a.created_at DESC`, [l.id, u.id])).rows;
  const my_application = mine.find((a) => a.status === 'pending' || a.status === 'approved') ?? null;
  const can_apply = !my_application && mine.length < MAX_APPLICATIONS_PER_LEAGUE;
  res.json(leagueView({ ...l, team_count: t.rows.length, teams: t.rows, editions, my_application, can_apply }, canManage));
}));

// Pravila bodovanja se mogu mijenjati i naknadno – tablica se uvijek računa iz odigranih utakmica.
leagues.put('/:id/rules', requireLeagueManager, wrap(async (req, res) => {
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
leagues.put('/:id/format', requireLeagueManager, wrap(async (req, res) => {
  const b = formatSettings.parse(req.body);
  const { rows } = await pool.query(
    'UPDATE leagues SET outfield_players = $2, has_goalkeeper = $3, match_minutes = COALESCE($4, match_minutes) WHERE id = $1 RETURNING *',
    [req.params.id, b.outfieldPlayers, b.hasGoalkeeper, b.matchMinutes ?? null]);
  if (!rows[0]) throw new HttpError(404, 'Liga ne postoji.');
  res.json(rows[0]);
}));

/**
 * Sezona i ciklus natjecanja. Postojeća liga se ovime uvrsti među izdanja nekog turnira,
 * pa se statistika igrača iz ranijih godina veže uz ovogodišnju.
 */
leagues.put('/:id/season', requireLeagueManager, wrap(async (req, res) => {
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

leagues.delete('/:id', requireLeagueManager, wrap(async (req, res) => {
  await pool.query('DELETE FROM leagues WHERE id = $1', [req.params.id]);
  res.status(204).end();
}));

leagues.put('/:id/teams', requireLeagueManager, wrap(async (req, res) => {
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

/**
 * Generiranje rasporeda prema formatu: liga (round-robin), eliminacija (ždrijeb)
 * ili kombinacija (ligaška faza pa eliminacija najboljih).
 */
leagues.post('/:id/generate', requireLeagueManager, wrap(async (req, res) => {
  const out = await tx(async (c) => {
    const l = (await c.query(
      `SELECT id, format, rounds, third_place, league_matches, knockout_teams, points_win, points_draw, points_loss
         FROM leagues WHERE id = $1 FOR UPDATE`, [req.params.id])).rows[0];
    if (!l) throw new HttpError(404, 'Liga ne postoji.');
    if ((await c.query('SELECT 1 FROM matches WHERE league_id = $1 LIMIT 1', [req.params.id])).rowCount) {
      throw new HttpError(409, 'Raspored je već generiran.');
    }
    // Ždrijeb ide po abecedi ekipa, pa je isti i nakon ponovnog generiranja.
    const ids = (await c.query(
      `SELECT lt.team_id FROM league_teams lt JOIN teams t ON t.id = lt.team_id
        WHERE lt.league_id = $1 ORDER BY t.name`, [req.params.id])).rows.map((r) => r.team_id);
    const result = await generateFixtures(c, l, ids);
    await c.query(`UPDATE leagues SET status = 'active' WHERE id = $1`, [req.params.id]);
    return result;
  });
  res.status(201).json(out);
}));

/** Ždrijeb eliminacije za prikaz (kola, utakmica za 3. mjesto, prvak). */
leagues.get('/:id/bracket', wrap(async (req, res) => {
  res.json(await bracketView(String(req.params.id)));
}));

/**
 * Kombinirani format: popunjavanje eliminacije iz tablice ligaške faze.
 * Radi se samo po završetku faze; `force` je za slučaj da organizator želi prije kraja.
 */
leagues.post('/:id/seed-knockout', requireLeagueManager, wrap(async (req, res) => {
  const b = z.object({ force: z.boolean().default(false) }).parse(req.body ?? {});
  const filled = await tx((c) => seedKnockout(c, String(req.params.id), b.force));
  res.json({ filled });
}));

leagues.delete('/:id/matches', requireLeagueManager, wrap(async (req, res) => {
  await tx(async (c) => {
    await c.query('DELETE FROM bookings WHERE match_id IN (SELECT id FROM matches WHERE league_id = $1)', [req.params.id]);
    await c.query('DELETE FROM matches WHERE league_id = $1', [req.params.id]);
    await c.query(`UPDATE leagues SET status = 'draft' WHERE id = $1`, [req.params.id]);
  });
  res.status(204).end();
}));

leagues.post('/:id/autoschedule', requireLeagueManager, wrap(async (req, res) => {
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
  await promoteDueKickoffs(pool);
  const { rows } = await pool.query(`${matchSelect} WHERE m.league_id = $1 ORDER BY m.round, m.starts_at NULLS LAST, h.name`, [req.params.id]);
  res.json(rows);
}));

// Tablica je tablica ligaške faze – utakmice eliminacije se u nju ne broje.
leagues.get('/:id/standings', wrap(async (req, res) => {
  const l = (await pool.query('SELECT * FROM leagues WHERE id = $1', [req.params.id])).rows[0];
  if (!l) throw new HttpError(404, 'Liga ne postoji.');
  res.json(await leagueStandings(pool, l));
}));

/**
 * Što treba pažnju: neraspoređene, kasne i utakmice na neaktivnim terenima, te odigrane
 * utakmice eliminacije bez pobjednika (neriješeno – treba upisati jedanaesterce).
 * Utakmica eliminacije kojoj se ekipe još ne znaju nije problem, pa se ne javlja.
 */
leagues.get('/:id/issues', wrap(async (req, res) => {
  const { rows } = await pool.query(
    `${matchSelect} WHERE m.league_id = $1 AND (
        (m.status <> 'finished' AND (
           (m.starts_at IS NULL AND (m.phase = 'league' OR (m.home_team_id IS NOT NULL AND m.away_team_id IS NOT NULL)))
           OR m.ends_at < now()
           OR (m.venue_id IS NOT NULL AND NOT v.active)))
        OR (m.status = 'finished' AND m.phase <> 'league'
            AND m.home_score = m.away_score AND m.home_pens IS NULL))
      ORDER BY m.round`, [req.params.id]);
  res.json(rows.map((m) => ({
    match: m,
    issue: m.status === 'finished' ? 'needs_winner'
      : m.starts_at === null ? 'unscheduled'
        : m.venue_active === false ? 'venue_inactive' : 'overdue',
  })));
}));

/**
 * Preglednost turnira. `rotateToken` izdaje novu poveznicu i time gasi staru –
 * korisno kad poveznica dospije nekamo gdje joj nije mjesto.
 */
leagues.put('/:id/visibility', requireLeagueManager, wrap(async (req, res) => {
  const b = visibilitySettings.merge(z.object({ rotateToken: z.boolean().default(false) })).parse(req.body);
  const { rows } = await pool.query(
    `UPDATE leagues SET visibility = $2,
            share_token = CASE WHEN $3 THEN encode(gen_random_bytes(16), 'hex') ELSE share_token END
      WHERE id = $1 RETURNING *`, [req.params.id, b.visibility, b.rotateToken]);
  if (!rows[0]) throw new HttpError(404, 'Liga ne postoji.');
  res.json(leagueView(rows[0], true));
}));

/** Način igranja. Mijenja se samo dok raspored nije generiran – inače bi ždrijeb ostao neuskladen. */
leagues.put('/:id/tournament', requireLeagueManager, wrap(async (req, res) => {
  const b = tournamentSettings.merge(z.object({
    rounds: z.union([z.literal(1), z.literal(2)]).default(1),
  })).parse(req.body);
  const row = await tx(async (c) => {
    if ((await c.query('SELECT 1 FROM matches WHERE league_id = $1 LIMIT 1', [req.params.id])).rowCount) {
      throw new HttpError(409, 'Raspored je već generiran. Obrišite utakmice prije promjene formata.', 'FIXTURES_EXIST');
    }
    const teams = (await c.query(
      'SELECT count(*)::int AS n FROM league_teams WHERE league_id = $1', [req.params.id])).rows[0].n;
    const { rows } = await c.query(
      `UPDATE leagues SET format = $2, rounds = $3, third_place = $4, league_matches = $5, knockout_teams = $6
        WHERE id = $1 RETURNING *`,
      [req.params.id, b.format, b.rounds, b.thirdPlace,
       b.format === 'hybrid' ? b.leagueMatches ?? (teams > 1 ? defaultLeagueMatches(teams) : null) : null,
       b.format === 'hybrid' ? b.knockoutTeams ?? (teams > 1 ? defaultKnockoutTeams(teams) : null) : null]);
    if (!rows[0]) throw new HttpError(404, 'Liga ne postoji.');
    return rows[0];
  });
  res.json(leagueView(row, true));
}));

/**
 * Nova ekipa izravno u turniru. Globalne ekipe vodi organizator sustava, ali vlasnik turnira
 * mora moći dodati svoje ekipe bez njega.
 */
leagues.post('/:id/teams', requireLeagueManager, wrap(async (req, res) => {
  const b = z.object({ name: z.string().min(2).max(80), captainId: z.string().uuid().nullish() }).parse(req.body);
  const row = await tx(async (c) => {
    if ((await c.query('SELECT 1 FROM matches WHERE league_id = $1 LIMIT 1', [req.params.id])).rowCount) {
      throw new HttpError(409, 'Raspored je već generiran. Obrišite utakmice prije promjene ekipa.');
    }
    const { rows } = await c.query('INSERT INTO teams(name, captain_id) VALUES ($1,$2) RETURNING *', [b.name, b.captainId ?? null]);
    await c.query('INSERT INTO league_teams(league_id, team_id) VALUES ($1,$2)', [req.params.id, rows[0].id]);
    return rows[0];
  });
  res.status(201).json(row);
}));

// --- Kotizacija (opcionalno) ---

/** Uključivanje/isključivanje i iznos kotizacije. Isključivanje čuva već evidentirane uplate. */
leagues.put('/:id/fee', requireLeagueManager, wrap(async (req, res) => {
  const b = feeSettings.parse(req.body);
  const { rows } = await pool.query(
    `UPDATE leagues SET fee_enabled = $2, fee_amount = $3, fee_currency = $4, fee_note = $5
      WHERE id = $1 RETURNING *`,
    [req.params.id, b.feeEnabled, b.feeAmount, b.feeCurrency, b.feeNote ?? null]);
  if (!rows[0]) throw new HttpError(404, 'Liga ne postoji.');
  res.json(rows[0]);
}));

/** Pregled uplata po ekipama + zbroj. Vidi ga organizator. */
leagues.get('/:id/fees', requireLeagueManager, wrap(async (req, res) => {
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
leagues.put('/:id/fees/:teamId', requireLeagueManager, wrap(async (req, res) => {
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
matches.use('/:id', matchAccess);

matches.get('/', wrap(async (req, res) => {
  await promoteDueKickoffs(pool);
  const q = z.object({ mine: z.enum(['true', 'false']).optional(), upcoming: z.enum(['true', 'false']).optional() }).parse(req.query);
  const u = req.user!;
  const { rows } = await pool.query(
    `${matchSelect}
      WHERE ($3::text <> 'true' OR m.referee_id = $1 OR l.owner_id = $1
             OR m.home_team_id IN (SELECT id FROM teams WHERE captain_id = $1)
             OR m.away_team_id IN (SELECT id FROM teams WHERE captain_id = $1))
        AND ($4::text <> 'true' OR m.status <> 'finished')
        AND ${VISIBLE_LEAGUES}
      ORDER BY m.starts_at NULLS LAST LIMIT 300`,
    [u.id, u.role === 'organizer', q.mine ?? 'false', q.upcoming ?? 'false']);
  // Rezultat upisuje voditelj natjecanja ili dodijeljeni sudac – aplikacija po tome nudi unos.
  res.json(rows.map((m) => ({ ...m, can_score: u.role === 'organizer' || m.league_owner_id === u.id || m.referee_id === u.id })));
}));

/**
 * Termin se zadaje samo početkom: kraj se ne zna unaprijed (nadoknada), pa se teren zauzme za uobičajeno
 * trajanje utakmice natjecanja, a stvarni kraj zabilježi gumb "Završi utakmicu". Kraj se može i zadati.
 */
const slotBody = z.object({
  venueId: z.string().uuid(), startsAt: z.string().datetime(), endsAt: z.string().datetime().nullish(), refereeId: z.string().uuid().nullish(),
});
async function slotEnd(matchId: string, startsAt: string, endsAt: string | null | undefined) {
  if (endsAt) return new Date(endsAt);
  const l = (await pool.query(
    'SELECT l.match_minutes FROM matches m JOIN leagues l ON l.id = m.league_id WHERE m.id = $1', [matchId])).rows[0];
  if (!l) throw new HttpError(404, 'Utakmica ne postoji.');
  return new Date(new Date(startsAt).getTime() + l.match_minutes * 60_000);
}

matches.post('/:id/check-slot', requireLeagueManager, wrap(async (req, res) => {
  const b = slotBody.parse(req.body);
  const m = (await pool.query('SELECT home_team_id, away_team_id FROM matches WHERE id = $1', [req.params.id])).rows[0];
  if (!m) throw new HttpError(404, 'Utakmica ne postoji.');
  res.json(await findConflicts(pool, {
    venueId: b.venueId, start: new Date(b.startsAt), end: await slotEnd(String(req.params.id), b.startsAt, b.endsAt),
    teamIds: [m.home_team_id, m.away_team_id].filter((id): id is string => !!id),
    refereeId: b.refereeId, excludeMatchId: String(req.params.id),
  }));
}));

matches.put('/:id/schedule', requireLeagueManager, wrap(async (req, res) => {
  const b = slotBody.parse(req.body);
  const endsAt = await slotEnd(String(req.params.id), b.startsAt, b.endsAt);
  const before = await matchDetails(String(req.params.id));
  await tx((c) => scheduleMatch(c, {
    matchId: String(req.params.id), venueId: b.venueId, startsAt: new Date(b.startsAt), endsAt,
    refereeId: b.refereeId, actorId: req.user!.id,
  }));
  const { rows } = await pool.query(`${matchSelect} WHERE m.id = $1`, [req.params.id]);
  res.json(rows[0]);
  // Promjena termina/terena -> email (stiže i izvan aplikacije) + push.
  const prev = before?.startsAt ? { startsAt: before.startsAt, venueName: before.venueName } : null;
  notifyMatchScheduled(String(req.params.id), prev).catch((e) => console.warn('Obavijest:', e));
}));

/**
 * Jedanaesterci u eliminaciji: bez njih neriješena utakmica nema pobjednika, pa ždrijeb stoji.
 * Čim su upisani, pobjednik se prenosi u sljedeće kolo.
 */
matches.put('/:id/penalties', requireLeagueManager, wrap(async (req, res) => {
  const b = z.object({
    homePens: z.number().int().min(0).max(50).nullable(),
    awayPens: z.number().int().min(0).max(50).nullable(),
  }).parse(req.body);
  if ((b.homePens === null) !== (b.awayPens === null)) throw new HttpError(400, 'Upišite jedanaesterce za obje ekipe.');
  if (b.homePens !== null && b.homePens === b.awayPens) throw new HttpError(400, 'Jedanaesterci ne mogu završiti neriješeno.');
  await tx(async (c) => {
    const { rowCount } = await c.query('UPDATE matches SET home_pens = $2, away_pens = $3 WHERE id = $1',
      [req.params.id, b.homePens, b.awayPens]);
    if (!rowCount) throw new HttpError(404, 'Utakmica ne postoji.');
    await advanceWinners(c, String(req.params.id));
  });
  const { rows } = await pool.query(`${matchSelect} WHERE m.id = $1`, [req.params.id]);
  res.json(rows[0]);
}));

matches.put('/:id/referee', requireLeagueManager, wrap(async (req, res) => {
  const { refereeId } = z.object({ refereeId: z.string().uuid().nullable() }).parse(req.body);
  await pool.query('UPDATE matches SET referee_id = $2 WHERE id = $1', [req.params.id, refereeId]);
  const { rows } = await pool.query(`${matchSelect} WHERE m.id = $1`, [req.params.id]);
  res.json(rows[0]);
}));
