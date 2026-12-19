// Demo podaci: npm run seed  (korisnici: lozinka "demo12345")
import bcrypt from 'bcryptjs';
import { pool, tx } from './db.js';
import { migrate } from './migrate.js';
import { roundRobin } from './lib/fixtures.js';

await migrate();
if ((await pool.query('SELECT 1 FROM users LIMIT 1')).rowCount) {
  console.log('Baza već ima podataka – seed preskočen.');
  await pool.end();
  process.exit(0);
}

const hash = await bcrypt.hash('demo12345', 10);
await tx(async (c) => {
  const user = async (email: string, name: string, role: string) =>
    (await c.query('INSERT INTO users(email,name,password_hash,role,email_verified_at) VALUES ($1,$2,$3,$4,now()) RETURNING id', [email, name, hash, role])).rows[0].id as string;
  await user('organizator@demo.hr', 'Ana Organizator', 'organizer');
  const k1 = await user('kapetan1@demo.hr', 'Ivan Kapetan', 'captain');
  const k2 = await user('kapetan2@demo.hr', 'Maja Kapetan', 'captain');
  await user('sudac@demo.hr', 'Marko Sudac', 'referee');

  for (const [n, k] of [['Dvorana Sjever', 'dvorana'], ['Igralište Park', 'teren'], ['Teren Škola', 'teren']]) {
    await c.query('INSERT INTO venues(name, kind) VALUES ($1,$2)', [n, k]);
  }
  const teamIds: string[] = [];
  for (const [i, n] of ['Lavovi', 'Orlovi', 'Vukovi', 'Medvjedi', 'Risovi', 'Sokolovi'].entries()) {
    teamIds.push((await c.query('INSERT INTO teams(name, captain_id) VALUES ($1,$2) RETURNING id', [n, i === 0 ? k1 : i === 1 ? k2 : null])).rows[0].id);
  }
  const lg = (await c.query(`INSERT INTO leagues(name, sport, status) VALUES ('Školska liga 2026/27','nogomet','active') RETURNING id`)).rows[0].id;
  for (const t of teamIds) await c.query('INSERT INTO league_teams VALUES ($1,$2)', [lg, t]);
  for (const p of roundRobin(teamIds)) {
    await c.query('INSERT INTO matches(league_id, round, home_team_id, away_team_id) VALUES ($1,$2,$3,$4)', [lg, p.round, p.home, p.away]);
  }
  for (const [n, cat, q] of [['Lopte (set od 10)', 'lopte', 10], ['Markeri', 'oprema', 40], ['Golovi (mali)', 'golovi', 4], ['Prsluci', 'oprema', 24]] as const) {
    await c.query('INSERT INTO equipment(name, category, quantity) VALUES ($1,$2,$3)', [n, cat, q]);
  }
});
console.log('Seed gotov. Prijava: organizator@demo.hr / kapetan1@demo.hr / sudac@demo.hr, lozinka: demo12345');
await pool.end();
