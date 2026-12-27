import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config.js';
import { errorHandler } from './lib/errors.js';
import { auth, users } from './routes/auth.js';
import { venues } from './routes/venues.js';
import { bookings, watches, checkin } from './routes/bookings.js';
import { teams, leagues, matches, series } from './routes/leagues.js';
import { players } from './routes/players.js';
import { applications } from './routes/applications.js';
import { matchEvents, leagueStats, playerStatsRouter } from './routes/events.js';
import { results } from './routes/results.js';
import { leaguePage, images } from './routes/league-page.js';
import { equipment, damage } from './routes/equipment.js';
import { notifications } from './routes/notifications.js';
import { games, availability } from './routes/games.js';
import { pool } from './db.js';

export function createApp() {
  const app = express();
  if (config.trustProxy) app.set('trust proxy', /^\d+$/.test(config.trustProxy) ? Number(config.trustProxy) : config.trustProxy);
  // upgrade-insecure-requests isključen: inače web poslužen preko http://localhost:4100 ne bi učitao vlastite datoteke.
  // Karta na stranici turnira je Googleov ugrađeni prikaz (učitava se tek na klik), pa ga okvir smije prikazati.
  app.use(helmet({ contentSecurityPolicy: { directives: {
    upgradeInsecureRequests: null, frameSrc: ["'self'", 'https://www.google.com', 'https://maps.google.com'],
  } } }));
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
  api.use('/teams', players);      // /teams/:id (prikaz ekipe), igrači i formacija
  api.use('/leagues', leagues);
  api.use('/leagues', leagueStats);   // /leagues/:id/scorers (strijelci natjecanja)
  api.use('/leagues', leaguePage);    // /leagues/:id/page i slike stranice turnira
  api.use('/images', images);         // javne slike stranica turnira
  api.use('/series', series);         // ciklusi natjecanja (izdanja po sezonama)
  api.use('/matches', matches);
  api.use('/matches', matchEvents);   // tijek utakmice: golovi i asistencije
  api.use('/players', playerStatsRouter);  // /players/:id/stats (učinak kroz godine)
  api.use('/applications', applications);   // prijave ekipa na natjecanje
  api.use('/', results);          // /matches/:id/result i /sync/results (sudac)
  api.use('/equipment', equipment);
  api.use('/damage-reports', damage);
  api.use('/notifications', notifications);   // zvonce
  api.use('/games', games);                   // utakmice izvan turnira i pozivi
  api.use('/availability', availability);     // dostupan za igru, pretraga po imenu
  app.use('/api', api);

  if (config.webDist) {
    const root = path.resolve(config.webDist);
    app.use(express.static(root, { index: false, maxAge: '1h' }));
    // SPA: svaka GET ruta izvan /api vraća index.html (React Router rješava ostalo).
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
      res.set('Cache-Control', 'no-cache').sendFile(path.join(root, 'index.html'));
    });
  }

  app.use((_req, res) => res.status(404).json({ error: 'Ruta ne postoji.' }));
  app.use(errorHandler);
  return app;
}
