import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { pool, tx } from '../db.js';
import { HttpError, wrap } from '../lib/errors.js';
import { requireAuth, signToken, requireRole, type Role } from '../lib/auth.js';

export const auth = Router();

const limiter = rateLimit({ windowMs: 15 * 60_000, limit: 50, standardHeaders: true, legacyHeaders: false });

const publicUser = (u: { id: string; email: string; name: string; role: Role }) =>
  ({ id: u.id, email: u.email, name: u.name, role: u.role });

auth.post('/register', limiter, wrap(async (req, res) => {
  const b = z.object({
    email: z.string().email().transform((s) => s.toLowerCase()),
    name: z.string().min(2).max(80),
    password: z.string().min(8).max(100),
  }).parse(req.body);
  const hash = await bcrypt.hash(b.password, 10);

  const user = await tx(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(42)'); // spriječi dva "prva" korisnika odjednom
    const first = (await c.query('SELECT 1 FROM users LIMIT 1')).rowCount === 0;
    const { rows } = await c.query(
      `INSERT INTO users(email, name, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING id, email, name, role`,
      [b.email, b.name, hash, first ? 'organizer' : 'captain']); // prvi korisnik = organizator
    return rows[0];
  });
  res.status(201).json({ token: signToken({ id: user.id, role: user.role }), user: publicUser(user) });
}));

auth.post('/login', limiter, wrap(async (req, res) => {
  const b = z.object({ email: z.string().email(), password: z.string() }).parse(req.body);
  const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [b.email.toLowerCase()]);
  const u = rows[0];
  if (!u || !(await bcrypt.compare(b.password, u.password_hash))) throw new HttpError(401, 'Pogrešan email ili lozinka.');
  res.json({ token: signToken({ id: u.id, role: u.role }), user: publicUser(u) });
}));

auth.get('/me', requireAuth, wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT id, email, name, role FROM users WHERE id = $1', [req.user!.id]);
  if (!rows[0]) throw new HttpError(401, 'Korisnik više ne postoji.');
  res.json(rows[0]);
}));

auth.post('/push-token', requireAuth, wrap(async (req, res) => {
  const { token } = z.object({ token: z.string().min(10).nullable() }).parse(req.body);
  await pool.query('UPDATE users SET push_token = $2 WHERE id = $1', [req.user!.id, token]);
  res.status(204).end();
}));

// --- Upravljanje korisnicima (organizator) ---
export const users = Router();
users.use(requireAuth, requireRole('organizer'));

users.get('/', wrap(async (_req, res) => {
  const { rows } = await pool.query('SELECT id, email, name, role, created_at FROM users ORDER BY created_at');
  res.json(rows);
}));

users.patch('/:id/role', wrap(async (req, res) => {
  const { role } = z.object({ role: z.enum(['organizer', 'captain', 'referee']) }).parse(req.body);
  if (req.params.id === req.user!.id && role !== 'organizer') {
    throw new HttpError(400, 'Ne možete sami sebi ukloniti ulogu organizatora.');
  }
  const { rows } = await pool.query('UPDATE users SET role = $2 WHERE id = $1 RETURNING id, email, name, role', [req.params.id, role]);
  if (!rows[0]) throw new HttpError(404, 'Korisnik ne postoji.');
  res.json(rows[0]);
}));

// Popis sudaca/kapetana (za dropdown pri dodjeli) dostupan organizatoru.
users.get('/by-role/:role', wrap(async (req, res) => {
  const role = z.enum(['organizer', 'captain', 'referee']).parse(req.params.role);
  const { rows } = await pool.query('SELECT id, name, email FROM users WHERE role = $1 ORDER BY name', [role]);
  res.json(rows);
}));
