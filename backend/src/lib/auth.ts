import jwt from 'jsonwebtoken';
import type { RequestHandler } from 'express';
import { config } from '../config.js';
import { HttpError } from './errors.js';

export type Role = 'organizer' | 'captain' | 'referee';
export interface AuthUser { id: string; role: Role; }

declare module 'express-serve-static-core' {
  interface Request { user?: AuthUser }
}

export const signToken = (u: AuthUser) =>
  jwt.sign(u, config.jwtSecret, { expiresIn: '30d' });

/** Provjerava JWT iz zaglavlja Authorization: Bearer <token>. */
export const requireAuth: RequestHandler = (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return next(new HttpError(401, 'Potrebna je prijava.'));
  try {
    const p = jwt.verify(header.slice(7), config.jwtSecret) as AuthUser;
    req.user = { id: p.id, role: p.role };
    next();
  } catch {
    next(new HttpError(401, 'Sesija je istekla, prijavite se ponovno.'));
  }
};

/** Role-based pristup: organizator uvijek prolazi. */
export const requireRole = (...roles: Role[]): RequestHandler => (req, _res, next) => {
  const role = req.user?.role;
  if (role && (role === 'organizer' || roles.includes(role))) return next();
  next(new HttpError(403, 'Nemate ovlasti za ovu radnju.'));
};
