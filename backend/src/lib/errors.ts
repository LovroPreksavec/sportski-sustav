import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

/** Omogućuje async handlere u Expressu bez try/catch u svakoj ruti. */
export const wrap = (fn: RequestHandler): RequestHandler => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

// Imena constraint-ova iz migracije -> razumljive poruke za korisnika.
const CONSTRAINT_MESSAGES: Record<string, string> = {
  bookings_no_overlap: 'Taj termin je već zauzet na odabranom terenu.',
  team_slots_no_overlap: 'Jedna od ekipa već ima utakmicu u tom terminu.',
  matches_referee_no_overlap: 'Sudac je u tom terminu već dodijeljen drugoj utakmici.',
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, code: err.code });
  }
  if (err instanceof ZodError) {
    return res.status(400).json({ error: 'Neispravni podaci.', details: err.flatten() });
  }
  // Tijelo zahtjeva prelazi limit (express.json limit) ili je neispravan JSON.
  const bodyErr = err as { type?: string; status?: number; statusCode?: number };
  if (bodyErr.type === 'entity.too.large') return res.status(413).json({ error: 'Zahtjev je prevelik.' });
  if ((bodyErr.status ?? bodyErr.statusCode) === 400 && bodyErr.type) return res.status(400).json({ error: 'Neispravan zahtjev.' });

  const pgErr = err as { code?: string; constraint?: string };
  if (pgErr.code === '23P01') { // exclusion_violation => konflikt termina
    return res.status(409).json({
      error: CONSTRAINT_MESSAGES[pgErr.constraint ?? ''] ?? 'Konflikt termina.',
      code: 'CONFLICT',
    });
  }
  if (pgErr.code === '23505') return res.status(409).json({ error: 'Zapis već postoji.', code: 'DUPLICATE' });
  if (pgErr.code === '23503') return res.status(400).json({ error: 'Povezani zapis ne postoji.', code: 'FK' });
  console.error(err);
  res.status(500).json({ error: 'Greška na poslužitelju.' });
};
