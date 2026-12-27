import { describe, it, expect } from 'vitest';
import { playerStats, scoreFromEvents, scorerSummary, type MatchEvent, type RosterPlayer } from '../src/lib/events.js';

const HOME = 'home-team';
const AWAY = 'away-team';

const roster: RosterPlayer[] = [
  { id: 'h1', name: 'Ivan Horvat', shirtNumber: 9, teamId: HOME },
  { id: 'h2', name: 'Luka Lukić', shirtNumber: 8, teamId: HOME },
  { id: 'a1', name: 'Petar Perić', shirtNumber: 7, teamId: AWAY },
];

let n = 0;
const ev = (e: Partial<MatchEvent>): MatchEvent => ({
  id: `e${++n}`, type: 'goal', teamId: HOME, minute: null, addedMinute: null, playerId: null, playerName: null,
  assistPlayerId: null, assistName: null, note: null, createdAt: '2026-01-01T12:00:00Z', ...e,
});

describe('tijek utakmice: rezultat iz zabilježenih golova', () => {
  it('golovi se zbrajaju ekipi kojoj su pripisani', () => {
    const events = [
      ev({ teamId: HOME, playerId: 'h1' }), ev({ teamId: AWAY, playerId: 'a1' }), ev({ teamId: HOME, playerId: 'h2' }),
    ];
    expect(scoreFromEvents(events, HOME, AWAY)).toEqual({ home: 2, away: 1 });
  });

  it('bez zapisa je 0:0', () => {
    expect(scoreFromEvents([], HOME, AWAY)).toEqual({ home: 0, away: 0 });
  });

  it('autogol ide protivniku u rezultat', () => {
    // Igrač domaćih (h1) zabija sebi: gol je pripisan gostima.
    const events = [ev({ teamId: AWAY, type: 'own_goal', playerId: 'h1' })];
    expect(scoreFromEvents(events, HOME, AWAY)).toEqual({ home: 0, away: 1 });
  });
});

describe('tijek utakmice: učinak po igraču', () => {
  it('broji golove i asistencije i veže igrača uz njegovu ekipu', () => {
    const events = [
      ev({ teamId: HOME, playerId: 'h1', assistPlayerId: 'h2' }),
      ev({ teamId: HOME, playerId: 'h1' }),
      ev({ teamId: AWAY, playerId: 'a1' }),
    ];
    const stats = playerStats(events, roster, HOME, AWAY);
    expect(stats.map((s) => [s.playerName, s.goals, s.assists])).toEqual([
      ['Ivan Horvat', 2, 0], ['Petar Perić', 1, 0], ['Luka Lukić', 0, 1],
    ]);
    expect(stats[0]).toMatchObject({ side: 'home', shirtNumber: 9, teamId: HOME });
    expect(stats[1].side).toBe('away');
  });

  it('autogol se strijelcu broji odvojeno i ostaje kod njegove ekipe', () => {
    const stats = playerStats([ev({ teamId: AWAY, type: 'own_goal', playerId: 'h1' })], roster, HOME, AWAY);
    expect(stats).toHaveLength(1);
    expect(stats[0]).toMatchObject({ playerName: 'Ivan Horvat', goals: 0, ownGoals: 1, side: 'home', teamId: HOME });
  });

  it('gol bez upisanog strijelca ulazi u rezultat, ali ne i u tablicu igrača', () => {
    const events = [ev({ teamId: HOME }), ev({ teamId: HOME, playerId: 'h2' })];
    expect(scoreFromEvents(events, HOME, AWAY).home).toBe(2);
    expect(playerStats(events, roster, HOME, AWAY)).toHaveLength(1);
  });

  it('igrač maknut iz sastava zadržava ime iz zapisa', () => {
    const stats = playerStats([ev({ playerId: 'bivsi', playerName: 'Bivši Igrač' })], roster, HOME, AWAY);
    expect(stats[0]).toMatchObject({ playerName: 'Bivši Igrač', goals: 1, shirtNumber: null });
  });
});

describe('sažetak strijelaca za popis utakmica', () => {
  it('spaja minute istog strijelca (i nadoknadu) i označava autogol', () => {
    const events = [
      ev({ teamId: HOME, playerId: 'h1', playerName: 'Ivan Horvat', minute: 12 }),
      ev({ teamId: HOME, playerId: 'h1', playerName: 'Ivan Horvat', minute: 34 }),
      ev({ teamId: HOME, playerId: 'h1', playerName: 'Ivan Horvat', minute: 45, addedMinute: 2 }),
      ev({ teamId: AWAY, type: 'own_goal', playerId: 'h2', playerName: 'Luka Lukić', minute: 50 }),
    ];
    const s = scorerSummary(events, HOME, AWAY);
    expect(s.home).toEqual(["Ivan Horvat 12', 34', 45+2'"]);
    expect(s.away).toEqual(["Luka Lukić (ag) 50'"]);
  });
});
