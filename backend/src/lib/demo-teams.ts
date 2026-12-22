import type { Queryable } from '../db.js';

/**
 * Testne ekipe s upisanim sastavom.
 *
 * Odvojene su od `seed.ts` jer se dodaju i u bazu koja već ima podataka
 * (`npm run seed:teams`): ekipa s poznatim imenom se preskače, pa se skripta
 * smije pokrenuti više puta. Ne diraju ni jedno natjecanje – organizator ih
 * sam dodaje u turnir kad ih treba.
 */

/** Postava 4-3-3 s dvojicom na klupi; brojevi dresova idu 1..13. */
const POSTAVA = [
  ['GK', true], ['DEF', true], ['DEF', true], ['DEF', true], ['DEF', true],
  ['MID', true], ['MID', true], ['MID', true], ['FWD', true], ['FWD', true], ['FWD', true],
  ['MID', false], ['DEF', false],
] as const;

/** Po ekipi: naziv, prezime sastava i imena igrača (13, redom po postavi). */
const EKIPE: { name: string; prezime: string; imena: string[] }[] = [
  {
    name: 'Jastrebovi', prezime: 'Horvat',
    imena: ['Tin', 'Vid', 'Borna', 'Lovro', 'Noa', 'Jakov', 'Fran', 'Toma', 'Rafael', 'Leon', 'Patrik', 'Mihael', 'Teo'],
  },
  {
    name: 'Zmajevi', prezime: 'Kovačević',
    imena: ['Domagoj', 'Šimun', 'Matej', 'Andrej', 'Ivor', 'Krešimir', 'Viktor', 'Zvonimir', 'Branimir', 'Dominik', 'Emanuel', 'Gabriel', 'Hrvoje'],
  },
  {
    name: 'Pume', prezime: 'Babić',
    imena: ['Iva', 'Dora', 'Lucija', 'Ema', 'Nika', 'Petra', 'Klara', 'Mia', 'Lana', 'Tena', 'Sara', 'Marta', 'Elena'],
  },
  {
    name: 'Tigrovi', prezime: 'Marić',
    imena: ['Stjepan', 'Antun', 'Mateo', 'Ivano', 'Bartol', 'Jure', 'Grgur', 'Mislav', 'Tomislav', 'Duje', 'Roko', 'Vedran', 'Zoran'],
  },
  {
    name: 'Delfini', prezime: 'Jurić',
    imena: ['Maja', 'Ana', 'Tea', 'Lara', 'Vita', 'Rita', 'Doris', 'Nina', 'Paula', 'Katja', 'Hana', 'Zoja', 'Lea'],
  },
  {
    name: 'Galebovi', prezime: 'Novak',
    imena: ['Ivan', 'Luka', 'Marko', 'Josip', 'Filip', 'Karlo', 'Petar', 'Nikola', 'Dario', 'Bruno', 'Goran', 'Ante', 'Davor'],
  },
];

export type DemoTeamResult = { name: string; id: string | null; players: number };

/**
 * Upisuje testne ekipe sa sastavom. `captainIds` su korisnici koji preuzimaju
 * prve ekipe redom (ostale ostaju bez kapetana, kao i inače dok ih netko ne preuzme).
 */
export async function addDemoTeams(c: Queryable, captainIds: (string | null)[] = []): Promise<DemoTeamResult[]> {
  const out: DemoTeamResult[] = [];
  for (const [i, e] of EKIPE.entries()) {
    const ins = await c.query(
      'INSERT INTO teams(name, captain_id) VALUES ($1,$2) ON CONFLICT (name) DO NOTHING RETURNING id',
      [e.name, captainIds[i] ?? null]);
    if (!ins.rowCount) { out.push({ name: e.name, id: null, players: 0 }); continue; }

    const teamId = ins.rows[0].id as string;
    for (const [j, [position, starter]] of POSTAVA.entries()) {
      await c.query(
        'INSERT INTO players(team_id, name, position, shirt_number, starter) VALUES ($1,$2,$3,$4,$5)',
        [teamId, `${e.imena[j]} ${e.prezime}`, position, j + 1, starter]);
    }
    out.push({ name: e.name, id: teamId, players: POSTAVA.length });
  }
  return out;
}
