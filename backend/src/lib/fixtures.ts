export interface Pairing { round: number; home: string; away: string }

const BYE = '__bye__';

/**
 * Round-robin raspored ("circle method"). Za neparan broj ekipa jedna je svako kolo slobodna.
 * rounds = 2 -> dvokružni sustav (u drugom krugu su domaćini i gosti zamijenjeni).
 */
export function roundRobin(teamIds: string[], rounds: 1 | 2 = 1): Pairing[] {
  const teams = [...new Set(teamIds)];
  if (teams.length < 2) return [];
  if (teams.length % 2 === 1) teams.push(BYE);

  const n = teams.length;
  const roundsPerLeg = n - 1;
  const out: Pairing[] = [];

  for (let r = 0; r < roundsPerLeg; r++) {
    for (let i = 0; i < n / 2; i++) {
      const a = teams[i];
      const b = teams[n - 1 - i];
      if (a === BYE || b === BYE) continue;
      // Izmjenjuj domaćina kako nitko ne igra uvijek doma ili uvijek u gostima.
      const [home, away] = (r + i) % 2 === 0 ? [a, b] : [b, a];
      out.push({ round: r + 1, home, away });
    }
    // Rotacija: prva ekipa miruje, ostale se pomiču za jedno mjesto.
    teams.splice(1, 0, teams.pop()!);
  }

  if (rounds === 2) {
    const first = [...out];
    for (const p of first) out.push({ round: p.round + roundsPerLeg, home: p.away, away: p.home });
  }
  return out;
}
