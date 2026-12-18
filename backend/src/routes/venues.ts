import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { HttpError, wrap } from '../lib/errors.js';
import { requireAuth, requireRole } from '../lib/auth.js';
import { parseRange } from '../lib/range.js';

export const venues = Router();
venues.use(requireAuth);

const body = z.object({
  name: z.string().min(2).max(100),
  kind: z.string().min(2).max(40).default('teren'),
  location: z.string().max(200).nullish(),
  active: z.boolean().optional(),
});

// qr_token se vraća samo organizatoru (ispis QR kodova); ostali ga dobivaju skeniranjem.
venues.get('/', wrap(async (req, res) => {
  const org = req.user!.role === 'organizer';
  const { rows } = await pool.query(
    `SELECT id, name, kind, location, active${org ? ', qr_token' : ''} FROM venues ORDER BY name`);
  res.json(rows);
}));

venues.post('/', requireRole('organizer'), wrap(async (req, res) => {
  const b = body.parse(req.body);
  const { rows } = await pool.query(
    'INSERT INTO venues(name, kind, location) VALUES ($1,$2,$3) RETURNING *', [b.name, b.kind, b.location ?? null]);
  res.status(201).json(rows[0]);
}));

venues.patch('/:id', requireRole('organizer'), wrap(async (req, res) => {
  const b = body.partial().parse(req.body);
  const { rows } = await pool.query(
    `UPDATE venues SET name = COALESCE($2, name), kind = COALESCE($3, kind),
            location = COALESCE($4, location), active = COALESCE($5, active)
      WHERE id = $1 RETURNING *`,
    [req.params.id, b.name ?? null, b.kind ?? null, b.location ?? null, b.active ?? null]);
  if (!rows[0]) throw new HttpError(404, 'Teren ne postoji.');
  res.json(rows[0]);
}));

venues.delete('/:id', requireRole('organizer'), wrap(async (req, res) => {
  await pool.query('DELETE FROM venues WHERE id = $1', [req.params.id]);
  res.status(204).end();
}));

/** Zauzeti termini terena u danom rasponu (prikaz kalendara). */
venues.get('/:id/availability', wrap(async (req, res) => {
  const q = z.object({ from: z.string().datetime(), to: z.string().datetime() }).parse(req.query);
  const { rows } = await pool.query<{ id: string; title: string; during: string; match_id: string | null }>(
    `SELECT id, title, during::text, match_id FROM bookings
      WHERE venue_id = $1 AND status = 'confirmed' AND during && tstzrange($2::timestamptz, $3::timestamptz)
      ORDER BY lower(during)`, [req.params.id, q.from, q.to]);
  res.json(rows.map((r) => ({ id: r.id, title: r.title, matchId: r.match_id, ...parseRange(r.during) })));
}));
