import { describe, it, expect } from 'vitest';
import {
  bracketSize, knockoutBracket, leaguePhaseRounds, loserOf, roundLabel, seedOrder, winnerOf,
} from '../src/lib/brackets.js';

const scored = (h: string | null, a: string | null, hs: number | null, as: number | null,
  hp: number | null = null, ap: number | null = null) =>
  ({ home_team_id: h, away_team_id: a, home_score: hs, away_score: as, home_pens: hp, away_pens: ap });

describe('ždrijeb eliminacije', () => {
  it('nositelji se slažu tako da se 1 i 2 sretnu tek u finalu', () => {
    expect(seedOrder(2)).toEqual([1, 2]);
    expect(seedOrder(4)).toEqual([1, 4, 2, 3]);
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });

  it('veličina ždrijeba je prva potencija dvojke koja prima sve', () => {
    expect([2, 3, 4, 5, 8, 9].map(bracketSize)).toEqual([2, 4, 4, 8, 8, 16]);
  });

  it('kola se imenuju od finala unatrag', () => {
    expect(roundLabel(3, 3)).toBe('Finale');
    expect(roundLabel(2, 3)).toBe('Polufinale');
    expect(roundLabel(1, 3)).toBe('Četvrtfinale');
  });

  it('8 ekipa daje 7 utakmica + utakmicu za 3. mjesto', () => {
    const ids = Array.from({ length: 8 }, (_, i) => `t${i + 1}`);
    const { rounds, matches } = knockoutBracket(ids, { thirdPlace: true });
    expect(rounds).toBe(3);
    expect(matches.filter((m) => m.phase === 'knockout')).toHaveLength(7);

    const first = matches.filter((m) => m.round === 1);
    expect(first.map((m) => [m.home, m.away])).toEqual([['t1', 't8'], ['t4', 't5'], ['t2', 't7'], ['t3', 't6']]);

    const final = matches.find((m) => m.round === 3 && m.phase === 'knockout')!;
    expect(final.label).toBe('Finale');
    expect(final.homeFrom).toEqual({ round: 2, slot: 0, role: 'winner' });

    const third = matches.find((m) => m.phase === 'third_place')!;
    expect(third.label).toBe('Za 3. mjesto');
    expect([third.homeFrom?.role, third.awayFrom?.role]).toEqual(['loser', 'loser']);
    expect([third.homeFrom?.slot, third.awayFrom?.slot]).toEqual([0, 1]);
  });

  it('slobodan prolaz ne stvara utakmicu – ekipa čeka u idućem kolu', () => {
    const { rounds, matches } = knockoutBracket(['a', 'b', 'c'], { thirdPlace: true });
    expect(rounds).toBe(2);
    // 3 ekipe u ždrijebu za 4: nositelj 1 prolazi dalje bez igranja.
    expect(matches.filter((m) => m.phase === 'knockout')).toHaveLength(2);
    expect(matches[0]).toMatchObject({ round: 1, slot: 1, home: 'b', away: 'c' });
    const final = matches.find((m) => m.round === 2 && m.phase === 'knockout')!;
    expect(final.home).toBe('a');
    expect(final.homeSeed).toBe(1);
    expect(final.awayFrom).toEqual({ round: 1, slot: 1, role: 'winner' });
    // Polufinala nisu dva, pa nema ni utakmice za 3. mjesto.
    expect(matches.some((m) => m.phase === 'third_place')).toBe(false);
  });

  it('kombinirani format slaže ždrijeb s mjestima nositelja umjesto ekipa', () => {
    const { matches } = knockoutBracket([null, null, null, null], { thirdPlace: false });
    expect(matches.filter((m) => m.round === 1).map((m) => [m.homeSeed, m.awaySeed])).toEqual([[1, 4], [2, 3]]);
    expect(matches.every((m) => m.home === null && m.away === null)).toBe(true);
  });

  it('manje od dvije ekipe nema ždrijeb', () => {
    expect(knockoutBracket(['a']).matches).toEqual([]);
  });
});

describe('tko ide dalje', () => {
  it('odlučuje rezultat, a kod neriješenog jedanaesterci', () => {
    expect(winnerOf(scored('a', 'b', 2, 1))).toBe('a');
    expect(winnerOf(scored('a', 'b', 0, 1))).toBe('b');
    expect(winnerOf(scored('a', 'b', 1, 1))).toBe(null);
    expect(winnerOf(scored('a', 'b', 1, 1, 4, 3))).toBe('a');
    expect(loserOf(scored('a', 'b', 1, 1, 4, 3))).toBe('b');
  });

  it('bez rezultata ili bez obje ekipe nema pobjednika', () => {
    expect(winnerOf(scored('a', 'b', null, null))).toBe(null);
    expect(winnerOf(scored('a', null, 3, 0))).toBe(null);
    expect(loserOf(scored('a', 'b', 1, 1))).toBe(null);
  });
});

describe('ligaška faza kombiniranog formata', () => {
  it('traži onoliko kola koliko treba za željeni broj utakmica po ekipi', () => {
    expect(leaguePhaseRounds(8, 3)).toBe(3);
    expect(leaguePhaseRounds(5, 4)).toBe(4);     // 5 ekipa: 5 kola, svako jedna slobodna
    expect(leaguePhaseRounds(4, 10)).toBe(3);    // više od punog kruga nije moguće
    expect(leaguePhaseRounds(4, 0)).toBe(1);
  });
});
