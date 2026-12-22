// Dodaje testne ekipe sa sastavom u postojeću bazu:  npm run seed:teams
// Za razliku od `npm run seed`, ne traži praznu bazu i ništa ne briše –
// ekipa koja već postoji se preskače, pa se smije pokrenuti više puta.
import { pool, tx } from './db.js';
import { addDemoTeams } from './lib/demo-teams.js';

const captains = (await pool.query(
  `SELECT id FROM users WHERE role = 'captain' AND deleted_at IS NULL ORDER BY created_at LIMIT 2`)).rows.map((r) => r.id as string);

const added = await tx((c) => addDemoTeams(c, captains));

for (const t of added) {
  console.log(t.id ? `+ ${t.name}: ${t.players} igrača` : `· ${t.name}: već postoji, preskočeno`);
}
const n = added.filter((t) => t.id).length;
console.log(n ? `Gotovo: ${n} novih ekipa sa sastavom.` : 'Nema novih ekipa – sve testne ekipe već postoje.');
await pool.end();
