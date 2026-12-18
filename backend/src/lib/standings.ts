export interface ScoringRules { points_win: number; points_draw: number; points_loss: number }
export interface FinishedMatch { home_team_id: string; away_team_id: string; home_score: number; away_score: number }
export interface Standing {
  teamId: string; name: string;
  played: number; won: number; drawn: number; lost: number;
  goalsFor: number; goalsAgainst: number; goalDiff: number; points: number;
}

/** Poredak: bodovi -> gol-razlika -> postignuti golovi -> međusobni susret (jednostavno) -> ime. */
export function computeStandings(
  teams: { id: string; name: string }[],
  matches: FinishedMatch[],
  rules: ScoringRules,
): Standing[] {
  const table = new Map<string, Standing>(
    teams.map((t) => [t.id, { teamId: t.id, name: t.name, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, goalDiff: 0, points: 0 }]),
  );

  for (const m of matches) {
    const h = table.get(m.home_team_id);
    const a = table.get(m.away_team_id);
    if (!h || !a) continue;
    h.played++; a.played++;
    h.goalsFor += m.home_score; h.goalsAgainst += m.away_score;
    a.goalsFor += m.away_score; a.goalsAgainst += m.home_score;
    if (m.home_score > m.away_score) { h.won++; a.lost++; h.points += rules.points_win; a.points += rules.points_loss; }
    else if (m.home_score < m.away_score) { a.won++; h.lost++; a.points += rules.points_win; h.points += rules.points_loss; }
    else { h.drawn++; a.drawn++; h.points += rules.points_draw; a.points += rules.points_draw; }
  }

  const rows = [...table.values()];
  for (const r of rows) r.goalDiff = r.goalsFor - r.goalsAgainst;
  return rows.sort((x, y) =>
    y.points - x.points || y.goalDiff - x.goalDiff || y.goalsFor - x.goalsFor || x.name.localeCompare(y.name, 'hr'));
}
