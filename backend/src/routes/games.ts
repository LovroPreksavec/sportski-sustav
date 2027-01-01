import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { pool, tx } from '../db.js';
import { HttpError, wrap } from '../lib/errors.js';
import { requireAuth, type AuthUser } from '../lib/auth.js';
import { notifyUsers } from '../lib/notify.js';
import { fmtWhen, publicBaseUrl } from '../lib/mail.js';

/**
 * Utakmice izvan turnira („igra se danas, fali nam dvoje").
 *
 * Organizator napravi utakmicu i zove igrače na tri načina:
 *  - po imenu: samo korisnike koji su uključili „mogu me pozvati",
 *  - u okolici: igrače koji su se označili dostupnima, unutar odabranog radijusa,
 *  - poveznicom: za WhatsApp/SMS, i onima koji se tek trebaju registrirati.
 *
 * Privatnost: lokacija dostupnog igrača sprema se zaokružena na ~1 km i nikad se ne vraća,
 * nego samo približna udaljenost. Dostupnost sama istječe (najviše 12 sati).
 */
export const games = Router();
games.use(requireAuth);
export const availability = Router();
availability.use(requireAuth);

export const MAX_GAMES_PER_DAY = 10;
export const MAX_INVITES_PER_GAME = 60;
export const MAX_NEARBY_SENDS = 3;
export const NEARBY_BATCH = 30;
export const RADII_KM = [2, 5, 10, 25] as const;

/** Lokacija se sprema i uspoređuje zaokružena na 0,01° (oko 1 km). */
const round2 = (x: number) => Math.round(x * 100) / 100;
const lat = z.number().min(-90).max(90).transform(round2);
const lng = z.number().min(-180).max(180).transform(round2);

/** Udaljenost u km između dvije točke (haversine); argumenti su SQL izrazi. */
export const distanceSql = (lat1: string, lng1: string, lat2: string, lng2: string) =>
  `(12742 * asin(least(1, sqrt(
     power(sin(radians((${lat2}) - (${lat1})) / 2), 2)
     + cos(radians(${lat1})) * cos(radians(${lat2})) * power(sin(radians((${lng2}) - (${lng1})) / 2), 2)))))`;

/** Približna udaljenost za prikaz: lokacije su zaokružene, pa preciznije od kilometra nema smisla. */
const approxKm = (d: unknown) => (d === null || d === undefined ? null : Math.max(1, Math.round(Number(d))));

const searchLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 120, standardHeaders: true, legacyHeaders: false });

// ---------------- Dostupnost ----------------

const availabilityView = (r: { available_until: Date | null; invitable: boolean; avail_lat: string | null }) => ({
  availableUntil: r.available_until && r.available_until > new Date() ? r.available_until : null,
  invitable: r.invitable,
  hasLocation: r.avail_lat !== null,
});

availability.get('/', wrap(async (req, res) => {
  const { rows } = await pool.query(
    'SELECT available_until, invitable, avail_lat FROM users WHERE id = $1', [req.user!.id]);
  res.json(availabilityView(rows[0]));
}));

/**
 * Dostupan sam za igru (na `hours` sati, uz lokaciju uređaja) ili više nisam.
 * `invitable` posebno: smije li me se naći po imenu i pozvati izravno.
 */
availability.put('/', wrap(async (req, res) => {
  const b = z.object({
    available: z.boolean().optional(),
    hours: z.number().int().min(1).max(12).default(3),
    lat: lat.optional(), lng: lng.optional(),
    invitable: z.boolean().optional(),
  }).parse(req.body);
  if (b.available && (b.lat === undefined || b.lng === undefined)) {
    throw new HttpError(400, 'Za dostupnost u okolici treba lokacija uređaja.', 'LOCATION_REQUIRED');
  }
  const { rows } = await pool.query(
    `UPDATE users SET
        available_until = CASE WHEN $2::boolean IS NULL THEN available_until
                               WHEN $2 THEN now() + make_interval(hours => $3) ELSE NULL END,
        avail_lat = CASE WHEN $2::boolean IS NULL THEN avail_lat WHEN $2 THEN $4::numeric ELSE NULL END,
        avail_lng = CASE WHEN $2::boolean IS NULL THEN avail_lng WHEN $2 THEN $5::numeric ELSE NULL END,
        invitable = COALESCE($6, invitable)
      WHERE id = $1 RETURNING available_until, invitable, avail_lat`,
    [req.user!.id, b.available ?? null, b.hours, b.lat ?? null, b.lng ?? null, b.invitable ?? null]);
  res.json(availabilityView(rows[0]));
}));

/** Pretraga po imenu – samo među onima koji su to dopustili, bez emaila i lokacije. */
availability.get('/people', searchLimiter, wrap(async (req, res) => {
  const q = z.string().trim().min(2).max(60).safeParse(req.query.q);
  if (!q.success) { res.json([]); return; }
  const like = `%${q.data.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const { rows } = await pool.query(
    `SELECT id, name, (available_until > now()) AS available FROM users
      WHERE invitable AND deleted_at IS NULL AND email_verified_at IS NOT NULL AND id <> $1 AND name ILIKE $2
      ORDER BY (available_until > now()) DESC NULLS LAST, name LIMIT 10`, [req.user!.id, like]);
  res.json(rows.map((r) => ({ id: r.id, name: r.name, available: !!r.available })));
}));

// ---------------- Utakmice ----------------

games.param('id', (_req, _res, next, id) => {
  if (!z.string().uuid().safeParse(id).success) return next(new HttpError(404, 'Utakmica ne postoji.'));
  next();
});

interface GameRow {
  id: string; organizer_id: string; organizer_name: string; title: string; sport: string;
  starts_at: Date; duration_min: number; place: string; lat: string | null; lng: string | null;
  players_needed: number; note: string | null; open_nearby: boolean; status: 'open' | 'cancelled';
  share_token: string; nearby_sends: number; accepted: number; my_status: string | null; distance: string | null;
}

/** Utakmica s brojem prihvaćenih, mojim odgovorom i udaljenošću od moje dostupnosti. */
const gameSelect = `
  SELECT g.*, o.name AS organizer_name,
         (SELECT count(*) FROM game_players p WHERE p.game_id = g.id AND p.status = 'accepted')::int AS accepted,
         (SELECT p.status FROM game_players p WHERE p.game_id = g.id AND p.user_id = $1) AS my_status,
         CASE WHEN g.lat IS NOT NULL AND me.avail_lat IS NOT NULL AND me.available_until > now()
              THEN ${distanceSql('me.avail_lat', 'me.avail_lng', 'g.lat', 'g.lng')} END AS distance
    FROM games g
    JOIN users o ON o.id = g.organizer_id
    JOIN users me ON me.id = $1`;

const isOrganizer = (g: GameRow, u: AuthUser) => g.organizer_id === u.id;
const shareUrl = (g: GameRow) => `${publicBaseUrl()}/igre/${g.id}?token=${g.share_token}`;
const ended = (g: GameRow) => new Date(g.starts_at).getTime() + g.duration_min * 60_000 < Date.now();

function gameView(g: GameRow, u: AuthUser) {
  const mine = isOrganizer(g, u);
  return {
    id: g.id, title: g.title, sport: g.sport, startsAt: g.starts_at, durationMin: g.duration_min,
    place: g.place, hasLocation: g.lat !== null, playersNeeded: g.players_needed, accepted: g.accepted,
    spotsLeft: Math.max(0, g.players_needed - g.accepted), note: g.note, openNearby: g.open_nearby,
    status: g.status, ended: ended(g), organizerName: g.organizer_name, isOrganizer: mine,
    myStatus: g.my_status, distanceKm: approxKm(g.distance),
    // Poveznicu za dijeljenje dobiva organizator i tko je već potvrdio dolazak.
    shareUrl: mine || g.my_status === 'accepted' ? shareUrl(g) : null,
    nearbySendsLeft: mine ? Math.max(0, MAX_NEARBY_SENDS - g.nearby_sends) : null,
  };
}

/**
 * `lock`: prvo zaključa redak utakmice, a tek onda čita broj prihvaćenih. U istom upitu s FOR UPDATE
 * broj bi se izračunao prije čekanja na ključ, pa bi dvojica mogla zauzeti zadnje mjesto.
 */
async function loadGame(c: PoolClient | typeof pool, id: string, u: AuthUser, lock = false): Promise<GameRow> {
  if (lock) await c.query('SELECT 1 FROM games WHERE id = $1 FOR UPDATE', [id]);
  const { rows } = await c.query<GameRow>(`${gameSelect} WHERE g.id = $2`, [u.id, id]);
  if (!rows[0]) throw new HttpError(404, 'Utakmica ne postoji.');
  return rows[0];
}

/** Tko smije vidjeti utakmicu: organizator, pozvani, tko ima poveznicu i (ako je otvorena) svi u okolici. */
function assertVisible(g: GameRow, u: AuthUser, token?: string) {
  if (isOrganizer(g, u) || g.my_status || g.open_nearby) return;
  if (token && token === g.share_token) return;
  throw new HttpError(404, 'Utakmica ne postoji ili ti nije dostupna.', 'GAME_NOT_VISIBLE');
}
const tokenOf = (q: unknown) => (typeof (q as { token?: unknown })?.token === 'string' ? (q as { token: string }).token : undefined);

/**
 * Moje utakmice, pozivi i (ako sam dostupan) otvorene utakmice u okolici.
 * `radius` (km) vrijedi za okolicu; zadano 10.
 */
games.get('/', wrap(async (req, res) => {
  const u = req.user!;
  const radius = Math.min(50, Math.max(1, Number(req.query.radius) || 10));
  // Utakmica ostaje na popisu još sat vremena nakon kraja, pa se vidi tko je bio.
  const current = `g.starts_at + make_interval(mins => g.duration_min) > now() - interval '1 hour'`;
  const mine = (await pool.query<GameRow>(
    `${gameSelect} WHERE g.organizer_id = $1 AND ${current} ORDER BY g.starts_at`, [u.id])).rows;
  const invited = (await pool.query<GameRow>(
    `${gameSelect} WHERE g.organizer_id <> $1 AND ${current}
        AND EXISTS (SELECT 1 FROM game_players p WHERE p.game_id = g.id AND p.user_id = $1 AND p.status <> 'declined')
      ORDER BY g.starts_at`, [u.id])).rows;
  const nearby = (await pool.query<GameRow>(
    `SELECT * FROM (${gameSelect}
       WHERE g.status = 'open' AND g.open_nearby AND g.organizer_id <> $1 AND g.starts_at > now() - interval '30 minutes'
         AND NOT EXISTS (SELECT 1 FROM game_players p WHERE p.game_id = g.id AND p.user_id = $1)) x
      WHERE x.distance <= $2::float8 AND x.accepted < x.players_needed
      ORDER BY x.starts_at LIMIT 20`, [u.id, radius])).rows;
  res.json({
    mine: mine.map((g) => gameView(g, u)),
    invited: invited.map((g) => gameView(g, u)),
    nearby: nearby.map((g) => gameView(g, u)),
  });
}));

const gameBody = z.object({
  title: z.string().trim().min(2).max(80),
  sport: z.string().trim().min(2).max(40).default('nogomet'),
  startsAt: z.string().datetime({ offset: true }),
  durationMin: z.number().int().min(15).max(300).default(90),
  place: z.string().trim().min(2).max(200),
  lat: lat.nullish(), lng: lng.nullish(),
  playersNeeded: z.number().int().min(1).max(30),
  note: z.string().trim().max(500).nullish().transform((v) => v || null),
  openNearby: z.boolean().default(true),
});

games.post('/', wrap(async (req, res) => {
  const u = req.user!;
  const b = gameBody.parse(req.body);
  const at = new Date(b.startsAt).getTime();
  if (at < Date.now() - 15 * 60_000) throw new HttpError(400, 'Početak je već prošao.', 'GAME_IN_PAST');
  if (at > Date.now() + 30 * 86_400_000) throw new HttpError(400, 'Utakmica se može najaviti najviše 30 dana unaprijed.', 'GAME_TOO_FAR');
  if ((b.lat == null) !== (b.lng == null)) throw new HttpError(400, 'Lokacija treba i širinu i dužinu.');
  const created = (await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM games WHERE organizer_id = $1 AND created_at > now() - interval '1 day'`, [u.id])).rows[0].n;
  if (created >= MAX_GAMES_PER_DAY) {
    throw new HttpError(429, `Najviše ${MAX_GAMES_PER_DAY} novih utakmica dnevno.`, 'RATE_LIMITED');
  }
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO games(organizer_id, title, sport, starts_at, duration_min, place, lat, lng, players_needed, note, open_nearby)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [u.id, b.title, b.sport, b.startsAt, b.durationMin, b.place, b.lat ?? null, b.lng ?? null, b.playersNeeded, b.note, b.openNearby]);
  res.status(201).json(gameView(await loadGame(pool, rows[0].id, u), u));
}));

games.get('/:id', wrap(async (req, res) => {
  const u = req.user!;
  const g = await loadGame(pool, String(req.params.id), u);
  assertVisible(g, u, tokenOf(req.query));
  // Organizator vidi sve pozvane i njihove odgovore; ostali samo tko dolazi.
  const { rows } = await pool.query(
    `SELECT p.user_id AS id, u.name, p.status, p.source FROM game_players p JOIN users u ON u.id = p.user_id
      WHERE p.game_id = $1 AND ($2 OR p.status = 'accepted')
      ORDER BY (p.status = 'accepted') DESC, p.responded_at NULLS LAST, u.name`, [g.id, isOrganizer(g, u)]);
  res.json({ ...gameView(g, u), players: rows });
}));

/** Organizator mijenja podatke (vrijeme, mjesto, broj igrača…). Pozvani dobiju obavijest o promjeni. */
games.put('/:id', wrap(async (req, res) => {
  const u = req.user!;
  const b = gameBody.parse(req.body);
  const g = await loadGame(pool, String(req.params.id), u);
  if (!isOrganizer(g, u)) throw new HttpError(403, 'Utakmicu mijenja samo onaj tko ju je napravio.', 'NOT_GAME_ORGANIZER');
  if (g.status !== 'open') throw new HttpError(409, 'Utakmica je otkazana.', 'GAME_CANCELLED');
  if (b.playersNeeded < g.accepted) {
    throw new HttpError(409, `Dolazak je već potvrdilo ${g.accepted} igrača.`, 'PLAYERS_ALREADY_ACCEPTED');
  }
  await pool.query(
    `UPDATE games SET title=$2, sport=$3, starts_at=$4, duration_min=$5, place=$6, lat=COALESCE($7, lat), lng=COALESCE($8, lng),
                      players_needed=$9, note=$10, open_nearby=$11 WHERE id = $1`,
    [g.id, b.title, b.sport, b.startsAt, b.durationMin, b.place, b.lat ?? null, b.lng ?? null, b.playersNeeded, b.note, b.openNearby]);
  const next = await loadGame(pool, g.id, u);
  if (+new Date(g.starts_at) !== +new Date(next.starts_at) || g.place !== next.place) {
    await notifyParticipants(g.id, {
      kind: 'game_changed', title: 'Promjena utakmice',
      body: `${next.title}: ${fmtWhen(next.starts_at)} · ${next.place}`, link: `/igre/${g.id}`,
    });
  }
  res.json(gameView(next, u));
}));

async function notifyParticipants(gameId: string, n: Parameters<typeof notifyUsers>[1]) {
  const { rows } = await pool.query(
    `SELECT user_id FROM game_players WHERE game_id = $1 AND status IN ('invited', 'accepted')`, [gameId]);
  await notifyUsers(rows.map((r) => r.user_id), n);
}

games.post('/:id/cancel', wrap(async (req, res) => {
  const u = req.user!;
  const g = await loadGame(pool, String(req.params.id), u);
  if (!isOrganizer(g, u)) throw new HttpError(403, 'Utakmicu otkazuje samo onaj tko ju je napravio.', 'NOT_GAME_ORGANIZER');
  if (g.status === 'cancelled') { res.json(gameView(g, u)); return; }
  await pool.query(`UPDATE games SET status = 'cancelled' WHERE id = $1`, [g.id]);
  await notifyParticipants(g.id, {
    kind: 'game_cancelled', title: 'Utakmica je otkazana', body: `${g.title}: ${fmtWhen(g.starts_at)} · ${g.place}`, link: `/igre/${g.id}`,
  });
  res.json(gameView(await loadGame(pool, g.id, u), u));
}));

/** Ima li još mjesta i je li utakmica otvorena za odgovore. */
function assertJoinable(g: GameRow) {
  if (g.status !== 'open') throw new HttpError(409, 'Utakmica je otkazana.', 'GAME_CANCELLED');
  if (ended(g)) throw new HttpError(409, 'Utakmica je već odigrana.', 'GAME_ENDED');
  if (g.accepted >= g.players_needed) throw new HttpError(409, 'Sva mjesta su popunjena.', 'GAME_FULL');
}

/**
 * Odgovor na poziv ili javljanje na utakmicu: `accept` true = dolazim, false = ne dolazim.
 * Bez poziva se može javiti samo na otvorenu utakmicu ili s poveznicom (`token`).
 */
games.post('/:id/respond', wrap(async (req, res) => {
  const u = req.user!;
  const b = z.object({ accept: z.boolean(), token: z.string().max(64).optional() }).parse(req.body);
  const g = await tx(async (c) => {
    // Zaključavanje utakmice: dvojica koji se jave istodobno ne mogu zauzeti zadnje mjesto obojica.
    const g = await loadGame(c, String(req.params.id), u, true);
    if (isOrganizer(g, u)) throw new HttpError(400, 'Organizator je na svojoj utakmici.');
    assertVisible(g, u, b.token);
    if (b.accept) {
      if (g.my_status !== 'accepted') assertJoinable(g);
      const source = g.my_status ? null : b.token && b.token === g.share_token ? 'link' : 'self';
      await c.query(
        `INSERT INTO game_players(game_id, user_id, status, source, responded_at) VALUES ($1,$2,'accepted',$3, now())
         ON CONFLICT (game_id, user_id) DO UPDATE SET status = 'accepted', responded_at = now()`,
        [g.id, u.id, source ?? 'self']);
    } else if (g.my_status) {
      await c.query(
        `UPDATE game_players SET status = 'declined', responded_at = now() WHERE game_id = $1 AND user_id = $2`, [g.id, u.id]);
    }
    return g;
  });
  const next = await loadGame(pool, g.id, u);
  if (b.accept !== (g.my_status === 'accepted')) {
    const name = (await pool.query('SELECT name FROM users WHERE id = $1', [u.id])).rows[0].name;
    await notifyUsers([g.organizer_id], {
      kind: 'game_response',
      title: b.accept ? `${name} dolazi` : `${name} ne dolazi`,
      body: `${g.title}: ${next.accepted}/${g.players_needed} igrača`, link: `/igre/${g.id}`,
    });
  }
  res.json(gameView(next, u));
}));

/** Ukupno pozvanih na utakmicu – granica protiv slanja poziva svima redom. */
async function invitedCount(c: PoolClient, gameId: string) {
  return (await c.query<{ n: number }>('SELECT count(*)::int AS n FROM game_players WHERE game_id = $1', [gameId])).rows[0].n;
}

async function sendInvites(g: GameRow, inviter: AuthUser, userIds: string[]) {
  if (!userIds.length) return;
  const name = (await pool.query('SELECT name FROM users WHERE id = $1', [inviter.id])).rows[0].name;
  await notifyUsers(userIds, {
    kind: 'game_invite', title: `${name} te zove na utakmicu`,
    body: `${g.title}: ${fmtWhen(g.starts_at)} · ${g.place}`, link: `/igre/${g.id}`,
  });
}

/** Poziv po imenu: samo korisnicima koji su dopustili da ih se pozove. */
games.post('/:id/invite', wrap(async (req, res) => {
  const u = req.user!;
  const b = z.object({ userIds: z.array(z.string().uuid()).min(1).max(20) }).parse(req.body);
  const { g, added } = await tx(async (c) => {
    const g = await loadGame(c, String(req.params.id), u, true);
    if (!isOrganizer(g, u)) throw new HttpError(403, 'Poziva onaj tko je napravio utakmicu.', 'NOT_GAME_ORGANIZER');
    if (g.status !== 'open' || ended(g)) throw new HttpError(409, 'Na ovu utakmicu se više ne poziva.', 'GAME_CLOSED');
    const room = MAX_INVITES_PER_GAME - await invitedCount(c, g.id);
    if (room <= 0) throw new HttpError(429, `Na jednu utakmicu može se pozvati najviše ${MAX_INVITES_PER_GAME} igrača.`, 'RATE_LIMITED');
    const { rows } = await c.query<{ user_id: string }>(
      `INSERT INTO game_players(game_id, user_id, status, source, invited_by)
       SELECT $1, u.id, 'invited', 'direct', $2 FROM users u
        WHERE u.id = ANY($3) AND u.id <> $2 AND u.invitable AND u.deleted_at IS NULL AND u.email_verified_at IS NOT NULL
        LIMIT $4
       ON CONFLICT DO NOTHING RETURNING user_id`, [g.id, u.id, b.userIds, room]);
    return { g, added: rows.map((r) => r.user_id) };
  });
  await sendInvites(g, u, added);
  res.json({ invited: added.length });
}));

/**
 * Poziv dostupnima u okolici: igračima koji su se označili dostupnima, unutar radijusa od mjesta
 * utakmice, najbližima prvo. Može se poslati najviše tri puta po utakmici, svaki put do 30 igrača.
 */
games.post('/:id/invite-nearby', wrap(async (req, res) => {
  const u = req.user!;
  const b = z.object({
    radiusKm: z.number().refine((r) => (RADII_KM as readonly number[]).includes(r), `Radijus: ${RADII_KM.join(', ')} km.`),
  }).parse(req.body);
  const { g, added } = await tx(async (c) => {
    const g = await loadGame(c, String(req.params.id), u, true);
    if (!isOrganizer(g, u)) throw new HttpError(403, 'Poziva onaj tko je napravio utakmicu.', 'NOT_GAME_ORGANIZER');
    if (g.status !== 'open' || ended(g)) throw new HttpError(409, 'Na ovu utakmicu se više ne poziva.', 'GAME_CLOSED');
    if (g.lat === null) throw new HttpError(400, 'Utakmica nema lokaciju, pa se ne zna što je okolica.', 'LOCATION_REQUIRED');
    if (g.nearby_sends >= MAX_NEARBY_SENDS) {
      throw new HttpError(429, `Poziv u okolici može se poslati najviše ${MAX_NEARBY_SENDS} puta po utakmici.`, 'RATE_LIMITED');
    }
    const room = Math.min(NEARBY_BATCH, MAX_INVITES_PER_GAME - await invitedCount(c, g.id));
    if (room <= 0) throw new HttpError(429, `Na jednu utakmicu može se pozvati najviše ${MAX_INVITES_PER_GAME} igrača.`, 'RATE_LIMITED');
    const { rows } = await c.query<{ user_id: string }>(
      `INSERT INTO game_players(game_id, user_id, status, source, invited_by)
       SELECT $1, x.id, 'invited', 'nearby', $2 FROM (
         SELECT u.id, ${distanceSql('$3::numeric', '$4::numeric', 'u.avail_lat', 'u.avail_lng')} AS d FROM users u
          WHERE u.available_until > now() AND u.id <> $2 AND u.deleted_at IS NULL AND u.email_verified_at IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM game_players p WHERE p.game_id = $1 AND p.user_id = u.id)
       ) x WHERE x.d <= $5::float8 ORDER BY x.d LIMIT $6
       ON CONFLICT DO NOTHING RETURNING user_id`, [g.id, u.id, g.lat, g.lng, b.radiusKm, room]);
    await c.query('UPDATE games SET nearby_sends = nearby_sends + 1 WHERE id = $1', [g.id]);
    return { g, added: rows.map((r) => r.user_id) };
  });
  await sendInvites(g, u, added);
  res.json({ invited: added.length, sendsLeft: Math.max(0, MAX_NEARBY_SENDS - g.nearby_sends - 1) });
}));
