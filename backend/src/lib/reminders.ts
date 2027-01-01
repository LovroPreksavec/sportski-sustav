import { pool } from '../db.js';
import { config } from '../config.js';
import { matchReminderMail } from './mail.js';
import { emailToUsers, matchDetails, notifyUsers } from './notify.js';

/**
 * Podsjetnik uoči utakmice. Email stiže i kad korisnik nije u aplikaciji.
 * Ključ za sprječavanje dvostrukog slanja uključuje vrijeme početka, pa se nakon
 * pomaka termina pošalje novi podsjetnik.
 */
export async function sendDueReminders(hours = config.reminderHours): Promise<number> {
  const { rows } = await pool.query<{ id: string; starts_at: Date }>(
    `SELECT id, starts_at FROM matches
      WHERE status = 'scheduled' AND starts_at IS NOT NULL
        AND starts_at > now() AND starts_at <= now() + make_interval(hours => $1)
      ORDER BY starts_at LIMIT 200`, [hours]);
  let sent = 0;
  for (const r of rows) {
    const m = await matchDetails(r.id);
    if (!m) continue;
    const key = `${m.id}:${new Date(r.starts_at).toISOString()}`;
    const n = await emailToUsers(
      [m.homeCaptain, m.awayCaptain, m.refereeId],
      (u) => matchReminderMail(u.email, u.name, m, hours),
      { kind: 'match_reminder', key },
    );
    if (n > 0) {
      sent += n;
      await notifyUsers([m.homeCaptain, m.awayCaptain, m.refereeId], {
        kind: 'match_reminder', title: 'Podsjetnik na utakmicu', body: `${m.homeName} – ${m.awayName} uskoro počinje.`,
        link: `/lige/${m.leagueId}`, data: { matchId: m.id },
      });
    }
  }
  return sent;
}

/** Periodična provjera podsjetnika. Vraća funkciju za zaustavljanje. */
export function startReminderWorker(): () => void {
  if (!config.remindersEnabled) {
    console.log('Podsjetnici su isključeni (REMINDERS=off).');
    return () => {};
  }
  const run = () => {
    sendDueReminders()
      .then((n) => { if (n) console.log(`Poslano podsjetnika: ${n}`); })
      .catch((e) => console.warn('Podsjetnici:', (e as Error).message));
  };
  const timer = setInterval(run, config.reminderIntervalMin * 60_000);
  timer.unref?.();
  setTimeout(run, 10_000).unref?.();   // prvi prolaz nakon pokretanja
  console.log(`Podsjetnici: svakih ${config.reminderIntervalMin} min, za utakmice u sljedećih ${config.reminderHours} h.`);
  return () => clearInterval(timer);
}
