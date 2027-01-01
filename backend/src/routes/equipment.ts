import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { HttpError, wrap } from '../lib/errors.js';
import { requireAuth, requireRole } from '../lib/auth.js';
import { notifyUsers } from '../lib/notify.js';

export const equipment = Router();
equipment.use(requireAuth);

const body = z.object({
  name: z.string().min(2).max(100),
  category: z.string().max(40).default('ostalo'),
  quantity: z.number().int().min(0).max(10000).default(1),
  venueId: z.string().uuid().nullish(),
});

equipment.get('/', wrap(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT e.id, e.name, e.category, e.quantity, e.status, e.venue_id, v.name AS venue_name,
            (SELECT count(*) FROM damage_reports d WHERE d.equipment_id = e.id AND d.status = 'open')::int AS open_reports
       FROM equipment e LEFT JOIN venues v ON v.id = e.venue_id ORDER BY e.name`);
  res.json(rows);
}));

equipment.post('/', requireRole('organizer'), wrap(async (req, res) => {
  const b = body.parse(req.body);
  const { rows } = await pool.query(
    'INSERT INTO equipment(name, category, quantity, venue_id) VALUES ($1,$2,$3,$4) RETURNING *',
    [b.name, b.category, b.quantity, b.venueId ?? null]);
  res.status(201).json(rows[0]);
}));

equipment.patch('/:id', requireRole('organizer'), wrap(async (req, res) => {
  const b = body.partial().extend({ status: z.enum(['ok', 'damaged', 'retired']).optional() }).parse(req.body);
  const { rows } = await pool.query(
    `UPDATE equipment SET name = COALESCE($2,name), category = COALESCE($3,category), quantity = COALESCE($4,quantity),
            status = COALESCE($5,status) WHERE id = $1 RETURNING *`,
    [req.params.id, b.name ?? null, b.category ?? null, b.quantity ?? null, b.status ?? null]);
  if (!rows[0]) throw new HttpError(404, 'Oprema ne postoji.');
  res.json(rows[0]);
}));

equipment.delete('/:id', requireRole('organizer'), wrap(async (req, res) => {
  await pool.query('DELETE FROM equipment WHERE id = $1', [req.params.id]);
  res.status(204).end();
}));

// Prijava oštećenja: svaka uloga (kapetan, sudac, organizator).
equipment.post('/:id/damage', wrap(async (req, res) => {
  const b = z.object({
    description: z.string().min(3).max(1000),
    severity: z.enum(['minor', 'major', 'unusable']).default('minor'),
  }).parse(req.body);
  const eq = (await pool.query('SELECT id, name FROM equipment WHERE id = $1', [req.params.id])).rows[0];
  if (!eq) throw new HttpError(404, 'Oprema ne postoji.');
  const { rows } = await pool.query(
    `INSERT INTO damage_reports(equipment_id, reporter_id, description, severity) VALUES ($1,$2,$3,$4) RETURNING *`,
    [eq.id, req.user!.id, b.description, b.severity]);
  if (b.severity !== 'minor') await pool.query(`UPDATE equipment SET status = 'damaged' WHERE id = $1 AND status = 'ok'`, [eq.id]);

  const orgs = (await pool.query(`SELECT id FROM users WHERE role = 'organizer' AND deleted_at IS NULL`)).rows.map((r) => r.id);
  notifyUsers(orgs, {
    kind: 'damage', title: 'Prijavljeno oštećenje opreme', body: `${eq.name}: ${b.description.slice(0, 80)}`,
    link: '/oprema', data: { reportId: rows[0].id },
  }).catch(() => undefined);
  res.status(201).json(rows[0]);
}));

export const damage = Router();
damage.use(requireAuth);

damage.get('/', wrap(async (req, res) => {
  const org = req.user!.role === 'organizer';
  const { rows } = await pool.query(
    `SELECT d.id, d.description, d.severity, d.status, d.created_at, d.resolved_at, e.id AS equipment_id, e.name AS equipment_name, u.name AS reporter_name
       FROM damage_reports d JOIN equipment e ON e.id = d.equipment_id JOIN users u ON u.id = d.reporter_id
      WHERE ($1 OR d.reporter_id = $2) ORDER BY d.status, d.created_at DESC LIMIT 300`, [org, req.user!.id]);
  res.json(rows);
}));

damage.patch('/:id/resolve', requireRole('organizer'), wrap(async (req, res) => {
  const { restore } = z.object({ restore: z.boolean().default(true) }).parse(req.body ?? {});
  const { rows } = await pool.query(
    `UPDATE damage_reports SET status = 'resolved', resolved_at = now() WHERE id = $1 RETURNING *`, [req.params.id]);
  if (!rows[0]) throw new HttpError(404, 'Prijava ne postoji.');
  if (restore) { // oprema je ispravna kad više nema otvorenih prijava
    await pool.query(
      `UPDATE equipment SET status = 'ok' WHERE id = $1 AND status = 'damaged'
         AND NOT EXISTS (SELECT 1 FROM damage_reports WHERE equipment_id = $1 AND status = 'open')`, [rows[0].equipment_id]);
  }
  res.json(rows[0]);
}));
