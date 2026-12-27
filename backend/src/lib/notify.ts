import { Expo, type ExpoPushMessage } from 'expo-server-sdk';
import { pool } from '../db.js';
import {
  fmtWhen, matchChangedMail, matchScheduledMail, queueMail, slotFreeMail,
  type Mail, type MatchInfo,
} from './mail.js';

const expo = new Expo();

/** Obavijest za zvonce u aplikaciji i push. `link` je putanja web aplikacije (npr. /lige/<id>). */
export interface Notice {
  kind: string; title: string; body: string; link?: string | null; data?: Record<string, unknown>;
}

/**
 * Obavijest korisnicima: spremi se u aplikaciji (zvonce) i pošalje pushom.
 * Greške ne smiju srušiti glavnu operaciju, pa se samo zabilježe.
 */
export async function notifyUsers(userIds: (string | null | undefined)[], n: Notice): Promise<void> {
  const ids = [...new Set(userIds.filter((x): x is string => !!x))];
  if (!ids.length) return;
  try {
    await pool.query(
      `INSERT INTO notifications(user_id, kind, title, body, link)
       SELECT id, $2, $3, $4, $5 FROM users WHERE id = ANY($1) AND deleted_at IS NULL`,
      [ids, n.kind, n.title.slice(0, 120), n.body.slice(0, 400), n.link ?? null]);
  } catch (e) {
    console.warn('Obavijest nije spremljena:', (e as Error).message);
  }
  await pushToUsers(ids, n.title, n.body, { ...n.data, type: n.kind, link: n.link ?? null });
}

/** Šalje push obavijest korisnicima. Greške ne smiju srušiti glavnu operaciju. */
async function pushToUsers(userIds: string[], title: string, body: string, data: Record<string, unknown> = {}) {
  if (!userIds.length) return;
  try {
    const { rows } = await pool.query<{ push_token: string }>(
      'SELECT push_token FROM users WHERE id = ANY($1) AND push_token IS NOT NULL', [userIds]);
    const messages: ExpoPushMessage[] = rows
      .filter((r) => Expo.isExpoPushToken(r.push_token))
      .map((r) => ({ to: r.push_token, title, body, data, sound: 'default' as const }));
    for (const chunk of expo.chunkPushNotifications(messages)) {
      await expo.sendPushNotificationsAsync(chunk);
    }
  } catch (e) {
    console.warn('Push obavijest nije poslana:', (e as Error).message);
  }
}

/**
 * Email obavijest korisnicima koji je nisu isključili. Šalje se samo na potvrđene adrese
 * (nepotvrđene i obrisane račune preskačemo). `dedupe` spriječava dvostruko slanje iste obavijesti.
 */
export async function emailToUsers(
  userIds: (string | null | undefined)[],
  make: (u: { id: string; name: string; email: string }) => Mail,
  dedupe?: { kind: string; key: string },
): Promise<number> {
  const ids = [...new Set(userIds.filter((x): x is string => !!x))];
  if (!ids.length) return 0;
  const { rows } = await pool.query<{ id: string; name: string; email: string }>(
    `SELECT id, name, email FROM users
      WHERE id = ANY($1) AND deleted_at IS NULL AND email_verified_at IS NOT NULL AND notify_email`, [ids]);
  let sent = 0;
  for (const u of rows) {
    if (dedupe) {
      const ins = await pool.query(
        `INSERT INTO sent_notifications(user_id, kind, dedupe_key) VALUES ($1,$2,$3)
         ON CONFLICT DO NOTHING RETURNING id`, [u.id, dedupe.kind, dedupe.key]);
      if (!ins.rowCount) continue;   // već poslano
    }
    queueMail(make(u));
    sent++;
  }
  return sent;
}

interface MatchRow extends MatchInfo {
  id: string; leagueId: string; refereeId: string | null; homeCaptain: string | null; awayCaptain: string | null;
}

/** Podaci o utakmici + tko je uz nju vezan (kapetani ekipa i sudac). */
export async function matchDetails(matchId: string): Promise<MatchRow | null> {
  const { rows } = await pool.query(
    `SELECT m.id, m.league_id, m.starts_at, m.referee_id, l.name AS league_name,
            COALESCE(h.name, 'ekipa još nije poznata') AS home_name,
            COALESCE(a.name, 'ekipa još nije poznata') AS away_name, v.name AS venue_name,
            h.captain_id AS home_captain, a.captain_id AS away_captain
       FROM matches m
       JOIN leagues l ON l.id = m.league_id
       LEFT JOIN teams h ON h.id = m.home_team_id
       LEFT JOIN teams a ON a.id = m.away_team_id
       LEFT JOIN venues v ON v.id = m.venue_id
      WHERE m.id = $1`, [matchId]);
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id, leagueId: r.league_id, leagueName: r.league_name, homeName: r.home_name, awayName: r.away_name,
    venueName: r.venue_name, startsAt: r.starts_at,
    refereeId: r.referee_id, homeCaptain: r.home_captain, awayCaptain: r.away_captain,
  };
}

const people = (m: MatchRow) => [m.homeCaptain, m.awayCaptain, m.refereeId];

/**
 * Termin utakmice je određen ili promijenjen (vrijeme i/ili teren) – javi kapetanima i sucu
 * emailom (stiže i izvan aplikacije) te pushom.
 */
export async function notifyMatchScheduled(
  matchId: string,
  prev: { startsAt: string | Date | null; venueName: string | null } | null,
): Promise<void> {
  const m = await matchDetails(matchId);
  if (!m) return;
  const changed = prev && (String(prev.startsAt ?? '') !== String(m.startsAt ?? '') || (prev.venueName ?? '') !== (m.venueName ?? ''));
  if (prev && !changed) return;                      // ništa se bitno nije promijenilo

  await emailToUsers(people(m), (u) => (prev ? matchChangedMail(u.email, u.name, m, prev) : matchScheduledMail(u.email, u.name, m)));
  await notifyUsers(people(m), {
    kind: 'match_schedule',
    title: prev ? 'Promjena termina' : 'Termin je određen',
    body: `${m.homeName} – ${m.awayName}: ${fmtWhen(m.startsAt)}, ${m.venueName ?? 'teren nije određen'}`,
    link: `/lige/${m.leagueId}`, data: { matchId },
  });
}

/**
 * Nakon otkazivanja rezervacije: nađi sve koji prate preklapajući termin,
 * a termin je sada stvarno slobodan, pa ih obavijesti.
 */
export async function notifyFreedSlot(venueId: string, during: string) {
  const { rows } = await pool.query<{ id: string; user_id: string; name: string }>(
    `SELECT w.id, w.user_id, v.name
       FROM slot_watches w JOIN venues v ON v.id = w.venue_id
      WHERE w.venue_id = $1 AND w.during && $2::tstzrange
        AND NOT EXISTS (
          SELECT 1 FROM bookings b
           WHERE b.venue_id = w.venue_id AND b.status = 'confirmed' AND b.during && w.during)`,
    [venueId, during]);
  if (!rows.length) return;
  await notifyUsers(rows.map((r) => r.user_id), {
    kind: 'slot_free', title: 'Termin je slobodan!',
    body: `Oslobodio se termin na: ${rows[0].name}. Rezerviraj prije drugih.`, link: '/termini', data: { venueId },
  });
  const when = fmtWhen(during.replace(/^[[(]"?/, '').split(/"?,/)[0]);
  await emailToUsers(rows.map((r) => r.user_id), (u) => slotFreeMail(u.email, u.name, rows[0].name, when));
  await pool.query('DELETE FROM slot_watches WHERE id = ANY($1)', [rows.map((r) => r.id)]);
}
