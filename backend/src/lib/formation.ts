/**
 * Formacija ekipe – računa se iz pozicija igrača u prvoj postavi.
 *
 * Format lige kaže koliko je igrača u polju i ima li vratar (10+1, 5+1, 5+0…).
 * Formacija je raspored tih igrača po linijama: obrana-vezni red-napad,
 * npr. 4-3-3 za format 10+1 ili 2-1-2 za format 5+1.
 */

export type Position = 'GK' | 'DEF' | 'MID' | 'FWD';

export const POSITIONS: Position[] = ['GK', 'DEF', 'MID', 'FWD'];
/** Linije u polju, redom od gola prema naprijed (vratar nije dio formacije). */
export const FIELD_LINES: Position[] = ['DEF', 'MID', 'FWD'];

export const POSITION_LABEL: Record<Position, string> = {
  GK: 'Vratar', DEF: 'Obrana', MID: 'Vezni red', FWD: 'Napad',
};

export interface LineupPlayer { position: Position; starter: boolean }
export interface TeamFormatRules { outfieldPlayers: number; hasGoalkeeper: boolean }

export interface Formation {
  /** Npr. "4-3-3"; prazno ako nema nijednog igrača u prvoj postavi. */
  label: string;
  /** Broj igrača po linijama u polju, redom DEF, MID, FWD. */
  lines: { position: Position; count: number }[];
  goalkeepers: number;
  outfield: number;
  /** Format lige, npr. "10+1". */
  format: string;
  /** Odgovara li prva postava formatu lige. */
  valid: boolean;
  /** Što ne valja (prazno kad je sastav uredan). */
  problems: string[];
}

/** Čitljiv zapis formata, npr. 10+1. */
export const formatLabel = (r: TeamFormatRules) => `${r.outfieldPlayers}+${r.hasGoalkeeper ? 1 : 0}`;

export function computeFormation(players: LineupPlayer[], rules: TeamFormatRules): Formation {
  const starters = players.filter((p) => p.starter);
  const count = (pos: Position) => starters.filter((p) => p.position === pos).length;
  const lines = FIELD_LINES.map((position) => ({ position, count: count(position) }));
  const goalkeepers = count('GK');
  const outfield = lines.reduce((sum, l) => sum + l.count, 0);

  const problems: string[] = [];
  const wantGk = rules.hasGoalkeeper ? 1 : 0;
  if (outfield !== rules.outfieldPlayers) {
    problems.push(outfield < rules.outfieldPlayers
      ? `U prvoj postavi nedostaje ${rules.outfieldPlayers - outfield} igrač(a) u polju.`
      : `U prvoj postavi je ${outfield - rules.outfieldPlayers} igrač(a) u polju viška.`);
  }
  if (goalkeepers !== wantGk) {
    problems.push(wantGk === 0
      ? 'Ovaj format se igra bez vratara.'
      : goalkeepers === 0 ? 'Nije određen vratar prve postave.' : 'Vratar prve postave može biti samo jedan.');
  }

  return {
    label: outfield > 0 ? lines.map((l) => l.count).join('-') : '',
    lines,
    goalkeepers,
    outfield,
    format: formatLabel(rules),
    valid: problems.length === 0,
    problems,
  };
}
