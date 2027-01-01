import { createApp } from './app.js';
import { config } from './config.js';
import { migrate } from './migrate.js';
import { pool } from './db.js';
import { startReminderWorker } from './lib/reminders.js';
import { promoteDueKickoffs } from './lib/match-clock.js';
import { pruneNotifications } from './routes/notifications.js';

const applied = await migrate();
if (applied.length) console.log('Migracije primijenjene:', applied.join(', '));

startReminderWorker();
// Najavljeni početci: utakmica ide "uživo" i kad je nitko ne otvori (čitanja to rade i sama).
setInterval(() => { promoteDueKickoffs(pool).catch((e) => console.warn('Početak utakmice:', e)); }, 30_000).unref();

// Stare obavijesti iz zvonca se brišu jednom na sat.
setInterval(() => { pruneNotifications().catch((e) => console.warn('Obavijesti:', e)); }, 3_600_000).unref();

const server = createApp().listen(config.port, config.host, () => console.log(`API sluša na http://${config.host}:${config.port}`));

const shutdown = () => server.close(() => pool.end().then(() => process.exit(0)));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
