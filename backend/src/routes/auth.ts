import { Router } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { pool, tx } from '../db.js';
import { HttpError, wrap } from '../lib/errors.js';
import { requireAuth, signToken, requireRole, type Role } from '../lib/auth.js';
import { accountDeletedMail, deleteRequestMail, publicBaseUrl, queueMail, verificationMail } from '../lib/mail.js';
import { notifyFreedSlot } from '../lib/notify.js';
import { createCaptcha, verifyCaptcha } from '../lib/captcha.js';
import { isDisposableEmail } from '../lib/disposable-email.js';
import { config } from '../config.js';
import type { PoolClient } from 'pg';

export const auth = Router();

const limiter = rateLimit({ windowMs: 15 * 60_000, limit: 50, standardHeaders: true, legacyHeaders: false });

const publicUser = (u: { id: string; email: string; name: string; role: Role }) =>
  ({ id: u.id, email: u.email, name: u.name, role: u.role });

// --- Potvrda email adrese ---
const VERIFY_TTL_H = 24;
const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

/** Novi jednokratni token (u bazi samo njegov hash) + mail s poveznicom (šalje se u pozadini). */
async function sendVerification(user: { id: string; email: string; name: string }) {
  const token = randomBytes(32).toString('base64url');
  await pool.query(
    `UPDATE users SET verify_token_hash = $2, verify_token_expires = now() + make_interval(hours => $3) WHERE id = $1`,
    [user.id, hashToken(token), VERIFY_TTL_H]);
  const link = `${publicBaseUrl()}/potvrda-emaila?token=${token}`;
  queueMail(verificationMail(user.email, user.name, link));
}

// --- Zaštita od masovnog otvaranja lažnih računa ---
// 1) captcha (bot mora pročitati sliku), 2) najviše REGISTER_LIMIT_PER_HOUR novih računa po IP-u,
// 3) bez jednokratnih email adresa, 4) račun se ne može koristiti dok se email ne potvrdi.
const tooMany = (error: string) => ({ error, code: 'RATE_LIMITED' });
const captchaLimiter = rateLimit({
  windowMs: 15 * 60_000, limit: 60, standardHeaders: true, legacyHeaders: false,
  message: tooMany('Previše zahtjeva za captchu. Pokušaj ponovno za nekoliko minuta.'),
});
// Broje se samo uspješne registracije (krivo prepisana captcha ne troši kvotu);
// pogađanje captche ograničava captchaLimiter jer svaki pokušaj traži novu sliku.
const registerLimiter = rateLimit({
  windowMs: 60 * 60_000, limit: config.registerLimitPerHour, standardHeaders: true, legacyHeaders: false,
  skipFailedRequests: true,
  message: tooMany('S ove mreže je otvoreno previše računa. Pokušaj ponovno za sat vremena.'),
});

/** Nova captcha za obrazac registracije: SVG slika + id koji se šalje uz odgovor. */
auth.get('/captcha', captchaLimiter, (_req, res) => {
  res.set('Cache-Control', 'no-store').json(createCaptcha());
});

auth.post('/register', registerLimiter, wrap(async (req, res) => {
  const b = z.object({
    email: z.string().email().transform((s) => s.toLowerCase()),
    name: z.string().min(2).max(80),
    password: z.string().min(8).max(100),
    captchaId: z.string().max(100).optional(),
    captchaAnswer: z.string().max(20).optional(),
  }).parse(req.body);
  // Captcha se provjerava prva: bez nje se ne saznaje ni postoji li email.
  if (config.captchaEnabled) {
    if (!b.captchaId || !b.captchaAnswer) throw new HttpError(400, 'Prepiši znakove sa slike.', 'CAPTCHA_REQUIRED');
    if (!verifyCaptcha(b.captchaId, b.captchaAnswer)) {
      throw new HttpError(400, 'Znakovi sa slike nisu točni. Pokušaj s novom slikom.', 'CAPTCHA_INVALID');
    }
  }
  if (isDisposableEmail(b.email)) {
    throw new HttpError(400, 'Adrese za jednokratnu upotrebu nisu dopuštene. Upiši svoju stalnu email adresu.', 'DISPOSABLE_EMAIL');
  }
  const hash = await bcrypt.hash(b.password, 10);

  const user = await tx(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(42)'); // spriječi dva "prva" korisnika odjednom
    if ((await c.query('SELECT 1 FROM users WHERE email = $1', [b.email])).rowCount) {
      throw new HttpError(409, 'Račun s tim emailom već postoji. Ako nisi potvrdio email, zatraži novu poveznicu.', 'EMAIL_TAKEN');
    }
    const first = (await c.query('SELECT 1 FROM users LIMIT 1')).rowCount === 0;
    const { rows } = await c.query(
      `INSERT INTO users(email, name, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING id, email, name, role`,
      [b.email, b.name, hash, first ? 'organizer' : 'viewer']); // prvi korisnik = organizator, ostali obični korisnici
    return rows[0];
  });
  // Bez tokena: prijava je moguća tek nakon potvrde emaila.
  await sendVerification(user);
  res.status(201).json({ verificationRequired: true, email: user.email });
}));

auth.post('/login', limiter, wrap(async (req, res) => {
  const b = z.object({ email: z.string().email(), password: z.string() }).parse(req.body);
  const { rows } = await pool.query('SELECT * FROM users WHERE email = $1 AND deleted_at IS NULL', [b.email.toLowerCase()]);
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
  const { rows } = await pool.query('SELECT id, email, name, role, notify_email FROM users WHERE id = $1 AND deleted_at IS NULL', [req.user!.id]);
  if (!rows[0]) throw new HttpError(401, 'Korisnik više ne postoji.');
  res.json(rows[0]);
}));

/** Uključivanje/isključivanje email obavijesti (podsjetnici, promjene termina). */
auth.patch('/me/preferences', requireAuth, wrap(async (req, res) => {
  const { notifyEmail } = z.object({ notifyEmail: z.boolean() }).parse(req.body);
  const { rows } = await pool.query(
    'UPDATE users SET notify_email = $2 WHERE id = $1 AND deleted_at IS NULL RETURNING id, email, name, role, notify_email',
    [req.user!.id, notifyEmail]);
  if (!rows[0]) throw new HttpError(401, 'Račun više ne postoji.');
  res.json(rows[0]);
}));

auth.post('/push-token', requireAuth, wrap(async (req, res) => {
  const { token } = z.object({ token: z.string().min(10).nullable() }).parse(req.body);
  await pool.query('UPDATE users SET push_token = $2 WHERE id = $1', [req.user!.id, token]);
  res.status(204).end();
}));

// --- Brisanje računa: zahtjev lozinkom -> mail s poveznicom -> potvrda ---
const DELETE_TTL_H = 1;

/** Sustav mora uvijek imati barem jednog organizatora. */
async function assertNotLastOrganizer(c: PoolClient | typeof pool, user: { id: string; role: Role }) {
  if (user.role !== 'organizer') return;
  const others = await c.query(`SELECT 1 FROM users WHERE role = 'organizer' AND deleted_at IS NULL AND id <> $1 LIMIT 1`, [user.id]);
  if (!others.rowCount) {
    throw new HttpError(409, 'Ti si jedini organizator. Prije brisanja računa dodijeli ulogu organizatora nekom drugom.', 'LAST_ORGANIZER');
  }
}

auth.post('/delete-account', requireAuth, limiter, wrap(async (req, res) => {
  const { password } = z.object({ password: z.string().min(1).max(100) }).parse(req.body);
  const { rows } = await pool.query('SELECT id, email, name, role, password_hash FROM users WHERE id = $1 AND deleted_at IS NULL', [req.user!.id]);
  const u = rows[0];
  if (!u) throw new HttpError(401, 'Račun više ne postoji.');
  if (!(await bcrypt.compare(password, u.password_hash))) throw new HttpError(403, 'Pogrešna lozinka.', 'WRONG_PASSWORD');
  await assertNotLastOrganizer(pool, u);

  const token = randomBytes(32).toString('base64url');
  await pool.query(
    `UPDATE users SET delete_token_hash = $2, delete_token_expires = now() + make_interval(hours => $3) WHERE id = $1`,
    [u.id, hashToken(token), DELETE_TTL_H]);
  queueMail(deleteRequestMail(u.email, u.name, `${publicBaseUrl()}/brisanje-racuna?token=${token}`));
  res.status(202).json({ email: u.email });
}));

auth.post('/delete-account/confirm', limiter, wrap(async (req, res) => {
  const { token } = z.object({ token: z.string().min(20).max(200) }).parse(req.body);
  const { user, freed } = await tx(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(42)'); // isti ključ kao registracija: broj organizatora se ne mijenja ispod nas
    const { rows } = await c.query(
      `SELECT id, email, name, role FROM users
        WHERE delete_token_hash = $1 AND delete_token_expires > now() AND deleted_at IS NULL FOR UPDATE`, [hashToken(token)]);
    const u = rows[0];
    if (!u) throw new HttpError(400, 'Poveznica nije ispravna ili je istekla. Zatraži brisanje ponovno.', 'INVALID_TOKEN');
    await assertNotLastOrganizer(c, u);

    // Buduće osobne rezervacije se otkazuju (termini utakmica pripadaju ligi i ostaju).
    const cancelled = await c.query<{ venue_id: string; during: string }>(
      `UPDATE bookings SET status = 'cancelled'
        WHERE user_id = $1 AND status = 'confirmed' AND match_id IS NULL AND upper(during) > now()
        RETURNING venue_id, during::text`, [u.id]);
    await c.query('DELETE FROM slot_watches WHERE user_id = $1', [u.id]);
    await c.query('UPDATE teams SET captain_id = NULL WHERE captain_id = $1', [u.id]);
    await c.query(`UPDATE matches SET referee_id = NULL WHERE referee_id = $1 AND status <> 'finished'`, [u.id]);
    // Anonimizacija: osobni podaci nestaju, povijest (odigrane utakmice, prijave štete) ostaje bez imena.
    const junk = await bcrypt.hash(randomBytes(32).toString('hex'), 10);
    await c.query(
      `UPDATE users SET email = 'obrisan-' || id || '@deleted.invalid', name = 'Obrisani korisnik', password_hash = $2,
              push_token = NULL, deleted_at = now(), delete_token_hash = NULL, delete_token_expires = NULL,
              verify_token_hash = NULL, verify_token_expires = NULL,
              available_until = NULL, avail_lat = NULL, avail_lng = NULL, invitable = false
        WHERE id = $1`, [u.id, junk]);
    // Njegove utakmice izvan turnira se otkazuju, a s tuđih odlazi.
    await c.query(`UPDATE games SET status = 'cancelled' WHERE organizer_id = $1 AND status = 'open'`, [u.id]);
    await c.query('DELETE FROM game_players WHERE user_id = $1', [u.id]);
    return { user: u, freed: cancelled.rows };
  });
  res.json({ ok: true });
  queueMail(accountDeletedMail(user.email, user.name));
  for (const f of freed) notifyFreedSlot(f.venue_id, f.during).catch((e) => console.warn(e));
}));

// --- Upravljanje korisnicima (organizator) ---
export const users = Router();
users.use(requireAuth, requireRole('organizer'));

users.get('/', wrap(async (_req, res) => {
  const { rows } = await pool.query('SELECT id, email, name, role, created_at FROM users WHERE deleted_at IS NULL ORDER BY created_at');
  res.json(rows);
}));

users.patch('/:id/role', wrap(async (req, res) => {
  const { role } = z.object({ role: z.enum(['viewer', 'organizer', 'captain', 'referee']) }).parse(req.body);
  if (req.params.id === req.user!.id && role !== 'organizer') {
    throw new HttpError(400, 'Ne možete sami sebi ukloniti ulogu organizatora.');
  }
  const { rows } = await pool.query('UPDATE users SET role = $2 WHERE id = $1 AND deleted_at IS NULL RETURNING id, email, name, role', [req.params.id, role]);
  if (!rows[0]) throw new HttpError(404, 'Korisnik ne postoji.');
  res.json(rows[0]);
}));

// Popis korisnika po ulozi (za dropdown pri dodjeli) dostupan organizatoru.
users.get('/by-role/:role', wrap(async (req, res) => {
  const role = z.enum(['viewer', 'organizer', 'captain', 'referee']).parse(req.params.role);
  const { rows } = await pool.query('SELECT id, name, email FROM users WHERE role = $1 AND deleted_at IS NULL ORDER BY name', [role]);
  res.json(rows);
}));
