import { createApp } from './app.js';
import { config } from './config.js';
import { migrate } from './migrate.js';
import { pool } from './db.js';
import { startReminderWorker } from './lib/reminders.js';

const applied = await migrate();
if (applied.length) console.log('Migracije primijenjene:', applied.join(', '));

startReminderWorker();

const server = createApp().listen(config.port, config.host, () => console.log(`API sluša na http://${config.host}:${config.port}`));

const shutdown = () => server.close(() => pool.end().then(() => process.exit(0)));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
