import { describe, it, expect } from 'vitest';
import { roundRobin } from '../src/lib/fixtures.js';
import { computeStandings } from '../src/lib/standings.js';

describe('roundRobin', () => {
  it('svaka ekipa igra sa svakom točno jednom (paran broj)', () => {
    const ids = ['A', 'B', 'C', 'D'];
    const p = roundRobin(ids);
    expect(p).toHaveLength(6);
    const pairs = new Set(p.map((x) => [x.home, x.away].sort().join('-')));
    expect(pairs.size).toBe(6);
    expect(Math.max(...p.map((x) => x.round))).toBe(3);
  });
  it('neparan broj ekipa: slobodno kolo, nitko ne igra dvaput u istom kolu', () => {
    const p = roundRobin(['A', 'B', 'C', 'D', 'E']);
    expect(p).toHaveLength(10);
    for (let r = 1; r <= 5; r++) {
      const inRound = p.filter((x) => x.round === r).flatMap((x) => [x.home, x.away]);
      expect(new Set(inRound).size).toBe(inRound.length);
    }
  });
  it('dvokružni sustav udvostručuje utakmice sa zamijenjenim domaćinima', () => {
    const p = roundRobin(['A', 'B', 'C', 'D'], 2);
    expect(p).toHaveLength(12);
    expect(p.filter((x) => x.home === 'A').length).toBe(3);
  });
});

describe('computeStandings', () => {
  const teams = [{ id: 'A', name: 'A' }, { id: 'B', name: 'B' }, { id: 'C', name: 'C' }];
  it('računa bodove po pravilima lige i sortira', () => {
    const t = computeStandings(teams, [
      { home_team_id: 'A', away_team_id: 'B', home_score: 2, away_score: 0 },
      { home_team_id: 'B', away_team_id: 'C', home_score: 1, away_score: 1 },
    ], { points_win: 3, points_draw: 1, points_loss: 0 });
    expect(t.map((x) => [x.name, x.points])).toEqual([['A', 3], ['C', 1], ['B', 1]]);
  });
  it('poštuje prilagođeno bodovanje (npr. 2-1-0)', () => {
    const t = computeStandings(teams, [{ home_team_id: 'A', away_team_id: 'B', home_score: 1, away_score: 0 }],
      { points_win: 2, points_draw: 1, points_loss: 0 });
    expect(t[0].points).toBe(2);
  });
});
