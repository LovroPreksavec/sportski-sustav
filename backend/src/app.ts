import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config.js';
import { errorHandler } from './lib/errors.js';
import { auth, users } from './routes/auth.js';
import { venues } from './routes/venues.js';
import { bookings, watches, checkin } from './routes/bookings.js';
import { teams, leagues, matches } from './routes/leagues.js';
import { results } from './routes/results.js';
import { equipment, damage } from './routes/equipment.js';
import { pool } from './db.js';

export function createApp() {
  const app = express();
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigins }));
  app.use(express.json({ limit: '200kb' }));

  app.get('/health', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  });

  const api = express.Router();
  api.use('/auth', auth);
  api.use('/users', users);
  api.use('/venues', venues);
  api.use('/bookings', bookings);
  api.use('/watches', watches);
  api.use('/checkin', checkin);
  api.use('/teams', teams);
  api.use('/leagues', leagues);
  api.use('/matches', matches);
  api.use('/', results);          // /matches/:id/result i /sync/results (sudac)
  api.use('/equipment', equipment);
  api.use('/damage-reports', damage);
  app.use('/api', api);

  app.use((_req, res) => res.status(404).json({ error: 'Ruta ne postoji.' }));
  app.use(errorHandler);
  return app;
}
