import jwt from 'jsonwebtoken';
import type { RequestHandler } from 'express';
import { config } from '../config.js';
import { HttpError } from './errors.js';
import { pool } from '../db.js';

/** 'viewer' = obični korisnik (zadana uloga): pregled liga, rasporeda i rezultata, bez rezervacija. */
export type Role = 'organizer' | 'captain' | 'referee' | 'viewer';
export interface AuthUser { id: string; role: Role; }

declare module 'express-serve-static-core' {
  interface Request { user?: AuthUser }
}

export const signToken = (u: AuthUser) =>
  jwt.sign(u, config.jwtSecret, { expiresIn: '30d', algorithm: 'HS256' });

/**
 * Provjerava JWT iz zaglavlja Authorization: Bearer <token>, a zatim i bazu:
 * obrisan račun odmah gubi pristup, a promjena uloge vrijedi bez ponovne prijave.
 */
export const requireAuth: RequestHandler = (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return next(new HttpError(401, 'Potrebna je prijava.'));
  let p: AuthUser;
  try {
    p = jwt.verify(header.slice(7), config.jwtSecret, { algorithms: ['HS256'] }) as AuthUser;
  } catch {
    return next(new HttpError(401, 'Sesija je istekla, prijavite se ponovno.'));
  }
  pool.query<{ role: Role }>('SELECT role FROM users WHERE id = $1 AND deleted_at IS NULL', [p.id])
    .then(({ rows }) => {
      if (!rows[0]) return next(new HttpError(401, 'Račun više ne postoji.'));
      req.user = { id: p.id, role: rows[0].role };
      next();
    })
    .catch(next);
};

/** Role-based pristup: organizator uvijek prolazi. */
export const requireRole = (...roles: Role[]): RequestHandler => (req, _res, next) => {
  const role = req.user?.role;
  if (role && (role === 'organizer' || roles.includes(role))) return next();
  next(new HttpError(403, 'Nemate ovlasti za ovu radnju.'));
};
