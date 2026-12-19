import { Router } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { pool, tx } from '../db.js';
import { HttpError, wrap } from '../lib/errors.js';
import { requireAuth, signToken, requireRole, type Role } from '../lib/auth.js';
import { publicBaseUrl, sendMail, verificationMail } from '../lib/mail.js';

export const auth = Router();

const limiter = rateLimit({ windowMs: 15 * 60_000, limit: 50, standardHeaders: true, legacyHeaders: false });

const publicUser = (u: { id: string; email: string; name: string; role: Role }) =>
  ({ id: u.id, email: u.email, name: u.name, role: u.role });

// --- Potvrda email adrese ---
const VERIFY_TTL_H = 24;
const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

/** Novi jednokratni token (u bazi samo njegov hash) + mail s poveznicom. Greška slanja se logira, ne ruši zahtjev. */
async function sendVerification(user: { id: string; email: string; name: string }) {
  const token = randomBytes(32).toString('base64url');
  await pool.query(
    `UPDATE users SET verify_token_hash = $2, verify_token_expires = now() + make_interval(hours => $3) WHERE id = $1`,
    [user.id, hashToken(token), VERIFY_TTL_H]);
  const link = `${publicBaseUrl()}/potvrda-emaila?token=${token}`;
  try { await sendMail(verificationMail(user.email, user.name, link)); return true; }
  catch (e) { console.error('[mail] slanje nije uspjelo:', e); return false; }
}

auth.post('/register', limiter, wrap(async (req, res) => {
  const b = z.object({
    email: z.string().email().transform((s) => s.toLowerCase()),
    name: z.string().min(2).max(80),
    password: z.string().min(8).max(100),
  }).parse(req.body);
  const hash = await bcrypt.hash(b.password, 10);

  const user = await tx(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(42)'); // spriječi dva "prva" korisnika odjednom
    if ((await c.query('SELECT 1 FROM users WHERE email = $1', [b.email])).rowCount) {
      throw new HttpError(409, 'Račun s tim emailom već postoji. Ako nisi potvrdio email, zatraži novu poveznicu.', 'EMAIL_TAKEN');
    }
    const first = (await c.query('SELECT 1 FROM users LIMIT 1')).rowCount === 0;
    const { rows } = await c.query(
      `INSERT INTO users(email, name, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING id, email, name, role`,
      [b.email, b.name, hash, first ? 'organizer' : 'captain']); // prvi korisnik = organizator
    return rows[0];
  });
  // Bez tokena: prijava je moguća tek nakon potvrde emaila.
  const mailSent = await sendVerification(user);
  res.status(201).json({ verificationRequired: true, email: user.email, mailSent });
}));

auth.post('/login', limiter, wrap(async (req, res) => {
  const b = z.object({ email: z.string().email(), password: z.string() }).parse(req.body);
  const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [b.email.toLowerCase()]);
  const u = rows[0];
  if (!u || !(await bcrypt.compare(b.password, u.password_hash))) throw new HttpError(401, 'Pogrešan email ili lozinka.');
  if (!u.email_verified_at) throw new HttpError(403, 'Email još nije potvrđen. Otvori poveznicu iz maila ili zatraži novu.', 'EMAIL_NOT_VERIFIED');
  res.json({ token: signToken({ id: u.id, role: u.role }), user: publicUser(u) });
}));

auth.post('/verify-email', limiter, wrap(async (req, res) => {
  const { token } = z.object({ token: z.string().min(20).max(200) }).parse(req.body);
  const { rows } = await pool.query(
    `UPDATE users SET email_verified_at = now(), verify_token_hash = NULL, verify_token_expires = NULL
      WHERE verify_token_hash = $1 AND verify_token_expires > now()
      RETURNING id, email, name, role`, [hashToken(token)]);
  if (!rows[0]) throw new HttpError(400, 'Poveznica nije ispravna ili je istekla. Zatraži novu.', 'INVALID_TOKEN');
  // Potvrda ujedno prijavljuje korisnika.
  res.json({ token: signToken({ id: rows[0].id, role: rows[0].role }), user: publicUser(rows[0]) });
}));

const resendLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 5, standardHeaders: true, legacyHeaders: false });
auth.post('/resend-verification', resendLimiter, wrap(async (req, res) => {
  const { email } = z.object({ email: z.string().email() }).parse(req.body);
  const { rows } = await pool.query('SELECT id, email, name FROM users WHERE email = $1 AND email_verified_at IS NULL', [email.toLowerCase()]);
  if (rows[0]) await sendVerification(rows[0]);
  res.status(204).end(); // isti odgovor uvijek – ne otkriva koji emailovi postoje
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
