// Demo podaci: npm run seed  (korisnici: lozinka "demo12345")
import bcrypt from 'bcryptjs';
import { pool, tx } from './db.js';
import { migrate } from './migrate.js';
import { roundRobin } from './lib/fixtures.js';
import { advanceWinners, generateFixtures, seedKnockout } from './lib/tournament.js';
import { addDemoTeams } from './lib/demo-teams.js';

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
  const org = await user('organizator@demo.hr', 'Ana Organizator', 'organizer');
  const k1 = await user('kapetan1@demo.hr', 'Ivan Kapetan', 'captain');
  const k2 = await user('kapetan2@demo.hr', 'Maja Kapetan', 'captain');
  await user('sudac@demo.hr', 'Marko Sudac', 'referee');
  // Obična (zadana) uloga: pregled – ali i vlastiti turnir, koji onda vodi sama.
  const korisnik = await user('korisnik@demo.hr', 'Petra Navijač', 'viewer');

  for (const [n, k] of [['Dvorana Sjever', 'dvorana'], ['Igralište Park', 'teren'], ['Teren Škola', 'teren']]) {
    await c.query('INSERT INTO venues(name, kind) VALUES ($1,$2)', [n, k]);
  }
  const teamIds: string[] = [];
  for (const [i, n] of ['Lavovi', 'Orlovi', 'Vukovi', 'Medvjedi', 'Risovi', 'Sokolovi'].entries()) {
    teamIds.push((await c.query('INSERT INTO teams(name, captain_id) VALUES ($1,$2) RETURNING id', [n, i === 0 ? k1 : i === 1 ? k2 : null])).rows[0].id);
  }
  // Demo sastavi: 4-3-3 u prvoj postavi + dvojica na klupi (format lige je 10+1).
  const IMENA = ['Ante', 'Bruno', 'Dario', 'Filip', 'Goran', 'Ivan', 'Josip', 'Karlo', 'Luka', 'Marko', 'Nikola', 'Petar', 'Roko'];
  const POSTAVA = ['GK', 'DEF', 'DEF', 'DEF', 'DEF', 'MID', 'MID', 'MID', 'FWD', 'FWD', 'FWD'] as const;
  /** Igrači po ekipi, bez vratara – iz njih se u demo podacima biraju strijelci. */
  const napadaci = new Map<string, string[]>();
  for (const [i, teamId] of teamIds.entries()) {
    const prezime = ['Lavić', 'Orlić', 'Vukić', 'Medvjed', 'Risić', 'Sokolić'][i];
    const ids: string[] = [];
    for (const [j, pos] of POSTAVA.entries()) {
      const id = (await c.query(
        'INSERT INTO players(team_id, name, position, shirt_number, starter) VALUES ($1,$2,$3,$4,true) RETURNING id',
        [teamId, `${IMENA[j]} ${prezime}`, pos, j + 1])).rows[0].id;
      if (pos !== 'GK') ids.push(id);
    }
    for (const [j, pos] of (['MID', 'DEF'] as const).entries()) {   // klupa
      await c.query('INSERT INTO players(team_id, name, position, shirt_number, starter) VALUES ($1,$2,$3,$4,false)',
        [teamId, `${IMENA[11 + j]} ${prezime}`, pos, 12 + j]);
    }
    napadaci.set(teamId, ids);
  }

  // Isti turnir kroz dvije sezone: prošlogodišnje izdanje je odigrano, ovogodišnje je u tijeku.
  // Zahvaljujući zajedničkom ciklusu, statistika igrača se može čitati kroz godine.
  const ciklus = (await c.query(`INSERT INTO league_series(name) VALUES ('Školska liga') RETURNING id`)).rows[0].id;

  /** Zapisuje gol u tijek utakmice i vraća koliko ih je ekipa zabila. */
  const golovi = async (matchId: string, teamId: string, n: number, seed: number) => {
    const ids = napadaci.get(teamId)!;
    for (let k = 0; k < n; k++) {
      const scorer = ids[(seed + k * 3) % ids.length];
      const assist = ids[(seed + k * 3 + 4) % ids.length];
      await c.query(
        `INSERT INTO match_events(match_id, team_id, type, player_id, player_name, assist_player_id, assist_name, minute)
         SELECT $1, $2, 'goal', p.id, p.name, a.id, a.name, $5
           FROM players p JOIN players a ON a.id = $4 WHERE p.id = $3`,
        [matchId, teamId, scorer, assist === scorer ? ids[(seed + k) % ids.length] : assist, 8 + k * 17 + (seed % 5)]);
    }
  };

  /**
   * Jedno izdanje turnira: parovi, a za odigrana kola i rezultat s tijekom utakmice
   * (golovi sa strijelcem i asistentom), da se vidi statistika igrača.
   */
  const izdanje = async (leagueId: string, odigranoKola: number, danaUnatrag: number) => {
    for (const t of teamIds) await c.query('INSERT INTO league_teams VALUES ($1,$2)', [leagueId, t]);
    for (const [i, pair] of roundRobin(teamIds).entries()) {
      const played = pair.round <= odigranoKola;
      const start = new Date(Date.now() - (danaUnatrag - pair.round * 7) * 86_400_000);
      start.setHours(18, 0, 0, 0);
      const hs = (i * 7) % 4, as = (i * 5) % 3;
      const id = (await c.query(
        `INSERT INTO matches(league_id, round, home_team_id, away_team_id, starts_at, ends_at, status, home_score, away_score, result_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [leagueId, pair.round, pair.home, pair.away,
         played ? start : null, played ? new Date(+start + 5_400_000) : null,
         played ? 'finished' : 'scheduled', played ? hs : null, played ? as : null, played ? start : null])).rows[0].id;
      if (played) {
        await golovi(id, pair.home, hs, i);
        await golovi(id, pair.away, as, i + 2);
      }
    }
  };

  const prosla = (await c.query(
    `INSERT INTO leagues(name, sport, status, outfield_players, has_goalkeeper, series_id, season, season_label, owner_id)
     VALUES ('Školska liga 2025/26','nogomet','finished',10,true,$1,2025,'2025/26',$2) RETURNING id`, [ciklus, org])).rows[0].id;
  await izdanje(prosla, 99, 400);          // cijela prošla sezona je odigrana

  const lg = (await c.query(
    `INSERT INTO leagues(name, sport, status, outfield_players, has_goalkeeper, series_id, season, season_label, owner_id)
     VALUES ('Školska liga 2026/27','nogomet','active',10,true,$1,2026,'2026/27',$2) RETURNING id`, [ciklus, org])).rows[0].id;
  await izdanje(lg, 2, 30);                // ovogodišnje izdanje: prva dva kola su odigrana

  // --- Turniri običnog korisnika: eliminacija i kombinacija (liga pa eliminacija) ---
  //
  // Petra nije organizator sustava, ali turnire koje je napravila vodi sama.

  /** Upisuje konačan rezultat i tijek utakmice; pobjednik odmah ide dalje. */
  const odigraj = async (m: { id: string; home_team_id: string; away_team_id: string }, hs: number, as: number, i: number) => {
    const start = new Date(Date.now() - (20 - i) * 86_400_000);
    start.setHours(19, 0, 0, 0);
    await c.query(
      `UPDATE matches SET starts_at = $2, ends_at = $3, status = 'finished', home_score = $4, away_score = $5, result_at = $2
        WHERE id = $1`, [m.id, start, new Date(+start + 5_400_000), hs, as]);
    await golovi(m.id, m.home_team_id, hs, i);
    await golovi(m.id, m.away_team_id, as, i + 2);
    await advanceWinners(c, m.id);
  };

  const cetiri = teamIds.slice(0, 4);
  const kup = (await c.query(
    `INSERT INTO leagues(name, sport, status, outfield_players, has_goalkeeper, season,
                         owner_id, format, third_place, visibility)
     VALUES ('Kup kvarta','nogomet','active',5,true,2026,$1,'knockout',true,'public') RETURNING *`, [korisnik])).rows[0];
  for (const t of cetiri) await c.query('INSERT INTO league_teams VALUES ($1,$2)', [kup.id, t]);
  await generateFixtures(c, kup, cetiri);
  // Oba polufinala su odigrana, pa finale i utakmica za 3. mjesto imaju svoje parove.
  const polufinala = (await c.query(
    `SELECT id, home_team_id, away_team_id FROM matches
      WHERE league_id = $1 AND phase = 'knockout' AND bracket_round = 1 ORDER BY slot`, [kup.id])).rows;
  await odigraj(polufinala[0], 2, 1, 1);
  await odigraj(polufinala[1], 0, 3, 2);

  // Kombinirani format (kao noviji format Lige prvaka): svatko igra 3 utakmice, najbolja 4 idu dalje.
  // Turnir se dijeli poveznicom, pa nije na javnom popisu.
  const velika = (await c.query(
    `INSERT INTO leagues(name, sport, status, outfield_players, has_goalkeeper, season,
                         owner_id, format, third_place, league_matches, knockout_teams, visibility)
     VALUES ('Liga prvaka kvarta','nogomet','active',5,true,2026,$1,'hybrid',false,3,4,'link') RETURNING *`, [korisnik])).rows[0];
  for (const t of teamIds) await c.query('INSERT INTO league_teams VALUES ($1,$2)', [velika.id, t]);
  await generateFixtures(c, velika, teamIds);
  const faza = (await c.query(
    `SELECT id, home_team_id, away_team_id FROM matches
      WHERE league_id = $1 AND phase = 'league' ORDER BY round, id`, [velika.id])).rows;
  for (const [i, m] of faza.entries()) await odigraj(m, (i * 3) % 4, (i * 2) % 3, i + 3);
  await seedKnockout(c, velika.id);        // ligaška faza je gotova -> eliminacija se popunjava iz tablice
  // Dodatne testne ekipe sa sastavom: nisu ni u jednom natjecanju, pa služe
  // za isprobavanje prijava i slaganja turnira (iste ih dodaje i npm run seed:teams).
  await addDemoTeams(c, [k1, k2]);

  for (const [n, cat, q] of [['Lopte (set od 10)', 'lopte', 10], ['Markeri', 'oprema', 40], ['Golovi (mali)', 'golovi', 4], ['Prsluci', 'oprema', 24]] as const) {
    await c.query('INSERT INTO equipment(name, category, quantity) VALUES ($1,$2,$3)', [n, cat, q]);
  }
});
console.log('Seed gotov. Prijava: organizator@demo.hr / kapetan1@demo.hr / sudac@demo.hr / korisnik@demo.hr, lozinka: demo12345');
await pool.end();
