import { Expo, type ExpoPushMessage } from 'expo-server-sdk';
import { pool } from '../db.js';

const expo = new Expo();

/** Šalje push obavijest korisnicima. Greške ne smiju srušiti glavnu operaciju. */
export async function pushToUsers(userIds: string[], title: string, body: string, data: Record<string, unknown> = {}) {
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
  await pushToUsers(rows.map((r) => r.user_id), 'Termin je slobodan! 🎉',
    `Oslobodio se termin na: ${rows[0].name}. Rezerviraj prije drugih.`, { type: 'slot_free', venueId });
  await pool.query('DELETE FROM slot_watches WHERE id = ANY($1)', [rows.map((r) => r.id)]);
}
