import { Router, raw } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { HttpError, wrap } from '../lib/errors.js';
import { requireAuth } from '../lib/auth.js';
import { leagueAccess, requireLeagueManager } from '../lib/access.js';

/**
 * Stranica turnira: opis (ograničeni Markdown), lokacija s kartom, naslovna slika i slike u opisu.
 *
 * Opis se sprema kao tekst, a crta ga klijent iz vlastitog parsera bez HTML-a, pa ni zlonamjeran
 * opis ne može podmetnuti skriptu. Poveznice smiju voditi samo na http(s), mailto i tel.
 */
export const leaguePage = Router();
leaguePage.use(requireAuth);
leaguePage.use('/:id', leagueAccess);

export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
export const MAX_IMAGES_PER_LEAGUE = 40;

/** Vrsta slike prema prvim bajtovima – zaglavlje Content-Type se ne uzima na vjeru. */
export function sniffImage(b: Buffer): 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.subarray(0, 6).toString('latin1'))) return 'image/gif';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

export const imageUrl = (id: string) => `/api/images/${id}`;

/** Prazan tekst znači "obriši". */
const optionalText = (max: number) => z.string().max(max).nullish().transform((v) => (v?.trim() ? v.trim() : null));

leaguePage.put('/:id/page', requireLeagueManager, wrap(async (req, res) => {
  const b = z.object({
    pageMd: z.string().max(20000).nullish().transform((v) => (v?.trim() ? v.replace(/\r\n/g, '\n') : null)),
    locationName: optionalText(200),
    locationUrl: optionalText(500).refine((v) => v === null || /^https:\/\/[^\s]+$/i.test(v),
      'Poveznica na kartu mora počinjati s https://'),
    coverImageId: z.string().uuid().nullish(),
  }).parse(req.body);
  if (b.coverImageId) {
    const own = await pool.query('SELECT 1 FROM league_images WHERE id = $1 AND league_id = $2', [b.coverImageId, req.params.id]);
    if (!own.rowCount) throw new HttpError(400, 'Naslovna slika ne pripada ovom turniru.', 'IMAGE_NOT_FOUND');
  }
  const { rows } = await pool.query(
    `UPDATE leagues SET page_md = $2, location_name = $3, location_url = $4, cover_image_id = $5 WHERE id = $1
     RETURNING page_md, location_name, location_url, cover_image_id`,
    [req.params.id, b.pageMd, b.locationName, b.locationUrl, b.coverImageId ?? null]);
  res.json(rows[0]);
}));

leaguePage.get('/:id/images', requireLeagueManager, wrap(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, mime_type, size_bytes, uploaded_at FROM league_images WHERE league_id = $1 ORDER BY uploaded_at`, [req.params.id]);
  res.json(rows.map((r) => ({ ...r, url: imageUrl(r.id) })));
}));

/** Slika se šalje kao sirovo tijelo zahtjeva (kao i potvrda uplate). */
leaguePage.post('/:id/images', requireLeagueManager, raw({ type: () => true, limit: MAX_IMAGE_BYTES }), wrap(async (req, res) => {
  const content = req.body as Buffer;
  if (!Buffer.isBuffer(content) || content.length === 0) throw new HttpError(400, 'Slika je prazna.');
  const mime = sniffImage(content);
  if (!mime) throw new HttpError(415, 'Podržane su slike PNG, JPEG, WebP i GIF.', 'UNSUPPORTED_IMAGE');
  const count = (await pool.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM league_images WHERE league_id = $1', [req.params.id])).rows[0].n;
  if (count >= MAX_IMAGES_PER_LEAGUE) {
    throw new HttpError(409, `Turnir može imati najviše ${MAX_IMAGES_PER_LEAGUE} slika. Obriši neku koja se ne koristi.`, 'TOO_MANY_IMAGES');
  }
  const { rows } = await pool.query(
    `INSERT INTO league_images(league_id, mime_type, size_bytes, content, uploaded_by) VALUES ($1,$2,$3,$4,$5)
     RETURNING id, mime_type, size_bytes, uploaded_at`,
    [req.params.id, mime, content.length, content, req.user!.id]);
  res.status(201).json({ ...rows[0], url: imageUrl(rows[0].id) });
}));

leaguePage.delete('/:id/images/:imageId', requireLeagueManager, wrap(async (req, res) => {
  const id = z.string().uuid().parse(req.params.imageId);
  await pool.query('DELETE FROM league_images WHERE id = $1 AND league_id = $2', [id, req.params.id]);
  res.status(204).end();
}));

/**
 * Javne slike: oznaka <img> (i slika u mobilnoj aplikaciji) ne šalje token, pa se ovdje ne traži prijava.
 * Adresa je slučajan uuid, a sadržaj se ne mijenja, pa se smije dugo čuvati u pregledniku.
 */
export const images = Router();
images.get('/:imageId', wrap(async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.imageId);
  if (!id.success) throw new HttpError(404, 'Slika ne postoji.');
  const { rows } = await pool.query('SELECT mime_type, content FROM league_images WHERE id = $1', [id.data]);
  if (!rows[0]) throw new HttpError(404, 'Slika ne postoji.');
  res.set({
    'Content-Type': rows[0].mime_type,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Content-Security-Policy': "default-src 'none'",
  });
  res.send(rows[0].content);
}));
