import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { pool, tx } from '../db.js';
import { HttpError, wrap } from '../lib/errors.js';
import { requireAuth } from '../lib/auth.js';
import { toRange, parseRange } from '../lib/range.js';
import { notifyFreedSlot } from '../lib/notify.js';
import { findConflicts } from '../lib/scheduling.js';

export const bookings = Router();
bookings.use(requireAuth);

const MAX_HOURS = 6;

const createBody = z.object({
  venueId: z.string().uuid(),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  title: z.string().max(120).optional(),
  teamId: z.string().uuid().nullish(),
});

const shape = (r: any) => ({
  id: r.id, venueId: r.venue_id, venueName: r.venue_name, userId: r.user_id, teamId: r.team_id,
  matchId: r.match_id, title: r.title, status: r.status, checkedIn: !!r.checked_in, ...parseRange(r.during),
});

bookings.get('/', wrap(async (req, res) => {
  const q = z.object({
    from: z.string().datetime().optional(), to: z.string().datetime().optional(),
    venueId: z.string().uuid().optional(), mine: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  }).parse(req.query);
  const { rows } = await pool.query(
    `SELECT b.id, b.venue_id, v.name AS venue_name, b.user_id, b.team_id, b.match_id, b.title, b.status, b.during::text,
            EXISTS (SELECT 1 FROM checkins c WHERE c.booking_id = b.id) AS checked_in
       FROM bookings b JOIN venues v ON v.id = b.venue_id
      WHERE b.status = 'confirmed'
        AND ($1::timestamptz IS NULL OR upper(b.during) > $1)
        AND ($2::timestamptz IS NULL OR lower(b.during) < $2)
        AND ($3::uuid IS NULL OR b.venue_id = $3)
        AND (NOT $4::boolean OR b.user_id = $5 OR b.team_id IN (SELECT id FROM teams WHERE captain_id = $5))
      ORDER BY lower(b.during) LIMIT 500`,
    [q.from ?? null, q.to ?? null, q.venueId ?? null, q.mine ?? false, req.user!.id]);
  res.json(rows.map(shape));
}));

/** Pregled konflikata prije rezervacije (UI prikaz "zauzeto"). */
bookings.post('/check', wrap(async (req, res) => {
  const b = createBody.parse(req.body);
  res.json(await findConflicts(pool, { venueId: b.venueId, start: new Date(b.startsAt), end: new Date(b.endsAt) }));
}));

/**
 * Rezervirati smije organizator i kapetan (za svoju ekipu); obični korisnik samo gleda raspored.
 * Uz ulogu se priznaje i stvarno kapetanstvo nad ekipom (npr. sucu koji je prijavio svoju ekipu).
 */
const canBook: RequestHandler = (req, _res, next) => {
  const { id, role } = req.user!;
  if (role === 'organizer' || role === 'captain') return next();
  pool.query('SELECT 1 FROM teams WHERE captain_id = $1 LIMIT 1', [id])
    .then(({ rowCount }) => next(rowCount ? undefined
      : new HttpError(403, 'Termin rezervira kapetan ekipe ili organizator. Prijavi ekipu na natjecanje ili zatraži ulogu od organizatora.', 'NOT_A_CAPTAIN')))
    .catch(next);
};

bookings.post('/', canBook, wrap(async (req, res) => {
  const b = createBody.parse(req.body);
  const start = new Date(b.startsAt), end = new Date(b.endsAt);
  const hours = (+end - +start) / 3_600_000;
  if (!(hours >= 0.25 && hours <= MAX_HOURS)) throw new HttpError(400, `Termin mora trajati između 15 minuta i ${MAX_HOURS} sati.`);
  if (+start < Date.now() - 60_000) throw new HttpError(400, 'Termin ne može biti u prošlosti.');

  const booking = await tx(async (c) => {
    const v = await c.query('SELECT 1 FROM venues WHERE id = $1 AND active', [b.venueId]);
    if (!v.rowCount) throw new HttpError(400, 'Teren ne postoji ili nije aktivan.');
    let teamId = b.teamId ?? null;
    if (req.user!.role === 'captain') { // kapetan rezervira samo za svoju ekipu
      const t = await c.query('SELECT id FROM teams WHERE captain_id = $1', [req.user!.id]);
      teamId = t.rows[0]?.id ?? null;
    }
    // Zaštita od duplog bookinga: EXCLUDE constraint baze odbija preklapanje (SQLSTATE 23P01 -> HTTP 409),
    // čak i kad dva zahtjeva stignu u istoj milisekundi.
    const { rows } = await c.query(
      `INSERT INTO bookings(venue_id, user_id, team_id, title, during)
       VALUES ($1,$2,$3,$4,$5::tstzrange) RETURNING id`,
      [b.venueId, req.user!.id, teamId, b.title ?? 'Rezervacija', toRange(start, end)]);
    return rows[0];
  });
  const full = await pool.query(
    `SELECT b.*, v.name AS venue_name, b.during::text FROM bookings b JOIN venues v ON v.id=b.venue_id WHERE b.id=$1`, [booking.id]);
  res.status(201).json(shape(full.rows[0]));
}));

bookings.delete('/:id', wrap(async (req, res) => {
  const cancelled = await tx(async (c) => {
    const { rows } = await c.query(
      `SELECT b.id, b.venue_id, b.user_id, b.match_id, b.during::text,
              EXISTS (SELECT 1 FROM teams t WHERE t.id = b.team_id AND t.captain_id = $2) AS is_team_captain
         FROM bookings b WHERE b.id = $1 AND b.status = 'confirmed' FOR UPDATE`, [req.params.id, req.user!.id]);
    const b = rows[0];
    if (!b) throw new HttpError(404, 'Rezervacija ne postoji.');
    const allowed = req.user!.role === 'organizer' || b.user_id === req.user!.id || b.is_team_captain;
    if (!allowed) throw new HttpError(403, 'Možete otkazati samo svoju rezervaciju.');
    if (b.match_id) throw new HttpError(409, 'Rezervaciju utakmice mijenja organizator preko rasporeda lige.');
    await c.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [b.id]);
    return b;
  });
  res.status(204).end();
  // Obavijesti one koji čekaju termin (nakon odgovora; greška ne smije utjecati na otkazivanje).
  notifyFreedSlot(cancelled.venue_id, cancelled.during).catch((e) => console.warn(e));
}));

// --- Praćenje termina ("javi mi kad se oslobodi") ---
export const watches = Router();
watches.use(requireAuth);

watches.get('/', wrap(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT w.id, w.venue_id, v.name AS venue_name, w.during::text FROM slot_watches w
       JOIN venues v ON v.id = w.venue_id WHERE w.user_id = $1 ORDER BY lower(w.during)`, [req.user!.id]);
  res.json(rows.map((r) => ({ id: r.id, venueId: r.venue_id, venueName: r.venue_name, ...parseRange(r.during) })));
}));

watches.post('/', wrap(async (req, res) => {
  const b = z.object({ venueId: z.string().uuid(), startsAt: z.string().datetime(), endsAt: z.string().datetime() }).parse(req.body);
  if (!(new Date(b.endsAt) > new Date(b.startsAt))) throw new HttpError(400, 'Neispravan raspon.');
  const { rows } = await pool.query(
    `INSERT INTO slot_watches(user_id, venue_id, during) VALUES ($1,$2,$3::tstzrange) RETURNING id`,
    [req.user!.id, b.venueId, toRange(b.startsAt, b.endsAt)]);
  res.status(201).json(rows[0]);
}));

watches.delete('/:id', wrap(async (req, res) => {
  await pool.query('DELETE FROM slot_watches WHERE id = $1 AND user_id = $2', [req.params.id, req.user!.id]);
  res.status(204).end();
}));

// --- QR check-in ---
export const checkin = Router();
checkin.use(requireAuth);

const EARLY_MIN = 30; // prijava je moguća do 30 min prije početka

checkin.post('/', wrap(async (req, res) => {
  const { qrToken } = z.object({ qrToken: z.string().min(8).max(100) }).parse(req.body);
  const v = await pool.query('SELECT id, name FROM venues WHERE qr_token = $1 AND active', [qrToken]);
  const venue = v.rows[0];
  if (!venue) throw new HttpError(404, 'Nepoznat QR kod terena.');

  const u = req.user!;
  const { rows } = await pool.query(
    `SELECT b.id, b.title, b.during::text FROM bookings b
      WHERE b.venue_id = $1 AND b.status = 'confirmed'
        AND b.during && tstzrange(now(), now() + make_interval(mins => $3))
        AND ( $4::text = 'organizer'
           OR b.user_id = $2
           OR b.team_id IN (SELECT id FROM teams WHERE captain_id = $2)
           OR b.match_id IN (SELECT id FROM matches WHERE referee_id = $2) )
      ORDER BY lower(b.during) LIMIT 1`,
    [venue.id, u.id, EARLY_MIN, u.role]);
  const booking = rows[0];
  if (!booking) throw new HttpError(404, `Nemate rezervaciju na terenu "${venue.name}" u ovom terminu.`, 'NO_BOOKING');

  const ins = await pool.query(
    `INSERT INTO checkins(booking_id, venue_id, user_id) VALUES ($1,$2,$3)
     ON CONFLICT (booking_id, user_id) DO NOTHING RETURNING at`, [booking.id, venue.id, u.id]);
  res.json({
    venue: venue.name, bookingId: booking.id, title: booking.title, ...parseRange(booking.during),
    alreadyCheckedIn: ins.rowCount === 0,
  });
}));
