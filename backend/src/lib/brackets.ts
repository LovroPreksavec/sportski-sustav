/**
 * Formati natjecanja: eliminacija i kombinacija (ligaška faza + eliminacija).
 *
 * Ždrijeb se slaže klasično: broj mjesta je prva potencija dvojke koja prima sve prijavljene,
 * a višak mjesta su slobodni prolazi (bye) koje dobivaju najbolji nositelji. Nositelj 1 i 2
 * mogu se sresti tek u finalu.
 *
 * Utakmica u ždrijebu ne mora imati poznate ekipe: umjesto njih stoji izvor
 * (pobjednik/gubitnik ranije utakmice) ili nositelj iz ligaške faze.
 */

export type Phase = 'league' | 'knockout' | 'third_place';
export type SourceRole = 'winner' | 'loser';

export interface BracketSource { round: number; slot: number; role: SourceRole }

export interface BracketMatch {
  /** 1 = prvo kolo eliminacije, `rounds` = finale. */
  round: number;
  slot: number;
  phase: 'knockout' | 'third_place';
  label: string;
  /** Poznata ekipa, ako je ždrijeb slagan s popisom ekipa. */
  home: string | null;
  away: string | null;
  /** Mjesto nositelja (1 = prvi); kod kombinacije se po njemu kasnije upisuje ekipa iz tablice. */
  homeSeed: number | null;
  awaySeed: number | null;
  homeFrom: BracketSource | null;
  awayFrom: BracketSource | null;
}

const ROUND_LABELS = ['Finale', 'Polufinale', 'Četvrtfinale', 'Osmina finala', 'Šesnaestina finala'];

/** Naziv kola gledano od kraja: zadnje kolo je finale. */
export function roundLabel(round: number, rounds: number): string {
  return ROUND_LABELS[rounds - round] ?? `${round}. kolo eliminacije`;
}

/**
 * Redoslijed nositelja po mjestima u ždrijebu: [1, 8, 4, 5, 2, 7, 3, 6] za 8 mjesta.
 * Tako najbolji nositelj uvijek igra protiv najslabijeg, a 1 i 2 se sretnu tek u finalu.
 */
export function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const mirror = order.length * 2 + 1;
    order = order.flatMap((s) => [s, mirror - s]);
  }
  return order;
}

/** Prva potencija dvojke koja prima `n` sudionika. */
export const bracketSize = (n: number) => { let s = 2; while (s < n) s *= 2; return s; };

type Cell =
  | { kind: 'team'; teamId: string | null; seed: number }
  | { kind: 'bye' }
  | { kind: 'from'; round: number; slot: number };

/**
 * Ždrijeb eliminacije za zadane sudionike (redom nositelja; `null` = mjesto koje se tek popunjava,
 * npr. iz ligaške faze). Slobodan prolaz ne stvara utakmicu – ekipa jednostavno čeka u idućem kolu.
 */
export function knockoutBracket(
  participants: (string | null)[],
  opts: { thirdPlace?: boolean } = {},
): { rounds: number; matches: BracketMatch[] } {
  const n = participants.length;
  if (n < 2) return { rounds: 0, matches: [] };

  const size = bracketSize(n);
  const rounds = Math.round(Math.log2(size));
  let current: Cell[] = seedOrder(size).map((seed) =>
    seed <= n ? { kind: 'team', teamId: participants[seed - 1], seed } : { kind: 'bye' });

  const matches: BracketMatch[] = [];
  for (let round = 1; round <= rounds; round++) {
    const next: Cell[] = [];
    for (let slot = 0; slot < current.length / 2; slot++) {
      const a = current[2 * slot];
      const b = current[2 * slot + 1];
      // Slobodan prolaz: protivnika nema, pa nema ni utakmice.
      if (a.kind === 'bye' || b.kind === 'bye') { next.push(a.kind === 'bye' ? b : a); continue; }
      matches.push({
        round, slot, phase: 'knockout', label: roundLabel(round, rounds),
        home: a.kind === 'team' ? a.teamId : null,
        away: b.kind === 'team' ? b.teamId : null,
        homeSeed: a.kind === 'team' ? a.seed : null,
        awaySeed: b.kind === 'team' ? b.seed : null,
        homeFrom: a.kind === 'from' ? { round: a.round, slot: a.slot, role: 'winner' } : null,
        awayFrom: b.kind === 'from' ? { round: b.round, slot: b.slot, role: 'winner' } : null,
      });
      next.push({ kind: 'from', round, slot });
    }
    current = next;
  }

  // Utakmica za 3. mjesto: gubitnici polufinala. Ima smisla samo kad su polufinala stvarno dva.
  if (opts.thirdPlace) {
    const semis = matches.filter((m) => m.round === rounds - 1);
    if (semis.length === 2) {
      matches.push({
        round: rounds, slot: 1, phase: 'third_place', label: 'Za 3. mjesto',
        home: null, away: null, homeSeed: null, awaySeed: null,
        homeFrom: { round: semis[0].round, slot: semis[0].slot, role: 'loser' },
        awayFrom: { round: semis[1].round, slot: semis[1].slot, role: 'loser' },
      });
    }
  }
  return { rounds, matches };
}

export interface ScoredMatch {
  home_team_id: string | null; away_team_id: string | null;
  home_score: number | null; away_score: number | null;
  home_pens: number | null; away_pens: number | null;
}

/**
 * Tko ide dalje. U eliminaciji neriješeno ne prolazi: tada odlučuju jedanaesterci,
 * a dok ih nema, pobjednika jednostavno nema (sučelje to javlja kao nedovršenu utakmicu).
 */
export function winnerOf(m: ScoredMatch): string | null {
  if (!m.home_team_id || !m.away_team_id || m.home_score === null || m.away_score === null) return null;
  if (m.home_score > m.away_score) return m.home_team_id;
  if (m.home_score < m.away_score) return m.away_team_id;
  if (m.home_pens !== null && m.away_pens !== null && m.home_pens !== m.away_pens) {
    return m.home_pens > m.away_pens ? m.home_team_id : m.away_team_id;
  }
  return null;
}

export const loserOf = (m: ScoredMatch): string | null => {
  const w = winnerOf(m);
  if (!w) return null;
  return w === m.home_team_id ? m.away_team_id : m.home_team_id;
};

/**
 * Koliko kola ligaške faze treba da svaka ekipa odigra `wanted` utakmica.
 * Round-robin daje jedno kolo = jedna utakmica po ekipi (uz neparan broj ekipa jedna je slobodna),
 * pa je dovoljno uzeti prvih `wanted` kola cijelog rasporeda.
 */
export const leaguePhaseRounds = (teams: number, wanted: number) =>
  Math.max(1, Math.min(wanted, teams % 2 === 1 ? teams : teams - 1));
