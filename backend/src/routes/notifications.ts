import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { wrap } from '../lib/errors.js';
import { requireAuth } from '../lib/auth.js';

/**
 * Zvonce: obavijesti u aplikaciji. Puni ih `notifyUsers` (lib/notify.ts) uz svaki push,
 * pa se mogu pročitati i na webu i kad push nije stigao.
 */
export const notifications = Router();
notifications.use(requireAuth);

/** Koliko dugo se obavijesti čuvaju. */
export const NOTIFICATION_KEEP_DAYS = 90;
const PAGE = 50;

const view = (r: Record<string, unknown>) => ({
  id: r.id, kind: r.kind, title: r.title, body: r.body, link: r.link, createdAt: r.created_at, read: !!r.read_at,
});

/** Zadnjih 50 obavijesti i broj nepročitanih (za značku na zvoncu). `?count=1` vraća samo broj. */
notifications.get('/', wrap(async (req, res) => {
  const unread = (await pool.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [req.user!.id])).rows[0].n;
  if (req.query.count) { res.json({ unread }); return; }
  const { rows } = await pool.query(
    `SELECT id, kind, title, body, link, created_at, read_at FROM notifications
      WHERE user_id = $1 ORDER BY created_at DESC LIMIT ${PAGE}`, [req.user!.id]);
  res.json({ unread, items: rows.map(view) });
}));

/** Označi pročitanim: navedene obavijesti ili, bez `ids`, sve. */
notifications.post('/read', wrap(async (req, res) => {
  const { ids } = z.object({ ids: z.array(z.string().uuid()).max(100).optional() }).parse(req.body);
  await pool.query(
    `UPDATE notifications SET read_at = now()
      WHERE user_id = $1 AND read_at IS NULL AND ($2::uuid[] IS NULL OR id = ANY($2))`,
    [req.user!.id, ids ?? null]);
  const unread = (await pool.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [req.user!.id])).rows[0].n;
  res.json({ unread });
}));

/** Briše stare obavijesti; pokreće se povremeno iz index.ts. */
export async function pruneNotifications(): Promise<number> {
  const r = await pool.query(
    `DELETE FROM notifications WHERE created_at < now() - make_interval(days => $1)`, [NOTIFICATION_KEEP_DAYS]);
  return r.rowCount ?? 0;
}
