import 'dotenv/config';

const isProd = process.env.NODE_ENV === 'production';

if (isProd && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 24)) {
  throw new Error('JWT_SECRET mora biti postavljen (min. 24 znaka) u produkciji.');
}

export const config = {
  port: Number(process.env.PORT ?? 4100),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/sportski_sustav',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-only-secret-change-me',
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5173').split(',').map((s) => s.trim()),
  /** Izgrađeni web (web/dist): ako je postavljen, API ga poslužuje na istom portu. */
  webDist: process.env.WEB_DIST || '',
  /** Iza reverse proxyja/tunela (npr. "loopback" ili "1"), da rate-limit vidi pravu IP adresu. */
  trustProxy: process.env.TRUST_PROXY || '',
  isProd,
};
