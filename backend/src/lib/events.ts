/**
 * Tijek utakmice: golovi i asistencije.
 *
 * Zapis je namjerno sitan – gol ima strijelca i (ako liga bilježi asistencije) asistenta.
 * Iz tih zapisa se izvodi dvoje:
 *  - rezultat utakmice (koliko je golova pripisano kojoj ekipi),
 *  - tablica učinka po igraču za tu utakmicu (golovi / asistencije / autogolovi).
 *
 * Autogol (`own_goal`) se u rezultatu pripisuje protivniku, a u statistici igrača
 * ostaje kod strijelca kao autogol – nikad mu se ne broji kao postignuti pogodak.
 */

export type MatchEventType = 'goal' | 'own_goal';
export type Side = 'home' | 'away';

export interface MatchEvent {
  id: string;
  type: MatchEventType;
  /** Ekipa kojoj gol ulazi u rezultat. */
  teamId: string;
  minute: number | null;
  /** Sudačka nadoknada: 45+2 je minute 45, addedMinute 2. */
  addedMinute: number | null;
  playerId: string | null;
  playerName: string | null;
  assistPlayerId: string | null;
  assistName: string | null;
  note: string | null;
  createdAt: string;
}

export interface RosterPlayer { id: string; name: string; shirtNumber: number | null; teamId: string }

export interface PlayerStat {
  playerId: string;
  playerName: string;
  shirtNumber: number | null;
  teamId: string;
  side: Side;
  goals: number;
  assists: number;
  ownGoals: number;
}

export interface Score { home: number; away: number }

/** Rezultat onakav kakav slijedi iz zabilježenih golova. */
export function scoreFromEvents(events: Pick<MatchEvent, 'teamId'>[], homeTeamId: string, awayTeamId: string): Score {
  return {
    home: events.filter((e) => e.teamId === homeTeamId).length,
    away: events.filter((e) => e.teamId === awayTeamId).length,
  };
}

/**
 * Učinak po igraču u jednoj utakmici. Gol bez upisanog strijelca ulazi u rezultat,
 * ali ne i u tablicu igrača – nema kome se pripisati.
 */
export function playerStats(events: MatchEvent[], roster: RosterPlayer[], homeTeamId: string, awayTeamId: string): PlayerStat[] {
  const byId = new Map(roster.map((p) => [p.id, p]));
  const out = new Map<string, PlayerStat>();

  const row = (playerId: string, fallbackName: string | null, teamId: string): PlayerStat => {
    const known = out.get(playerId);
    if (known) return known;
    const p = byId.get(playerId);
    const team = p?.teamId ?? teamId;
    const fresh: PlayerStat = {
      playerId,
      playerName: p?.name ?? fallbackName ?? 'Nepoznat igrač',
      shirtNumber: p?.shirtNumber ?? null,
      teamId: team,
      side: team === homeTeamId ? 'home' : 'away',
      goals: 0, assists: 0, ownGoals: 0,
    };
    out.set(playerId, fresh);
    return fresh;
  };

  for (const e of events) {
    if (e.playerId) {
      // Kod autogola je strijelac igrač one ekipe kojoj gol NIJE pripisan.
      const scorerTeam = e.type === 'own_goal'
        ? (e.teamId === homeTeamId ? awayTeamId : homeTeamId)
        : e.teamId;
      const r = row(e.playerId, e.playerName, scorerTeam);
      if (e.type === 'own_goal') r.ownGoals++; else r.goals++;
    }
    if (e.assistPlayerId) row(e.assistPlayerId, e.assistName, e.teamId).assists++;
  }

  return [...out.values()].sort((a, b) =>
    (b.goals + b.assists) - (a.goals + a.assists) || b.goals - a.goals || a.playerName.localeCompare(b.playerName, 'hr'));
}

/** Minuta gola kao na semaforu: 23', 45+2'. */
export const fmtMinute = (minute: number, added?: number | null) => `${minute}${added ? `+${added}` : ''}'`;

/** Kratki sažetak za popis utakmica: "Marko Marić 12', 34'" po ekipama (ikona + imena strijelaca). */
export function scorerSummary(events: MatchEvent[], homeTeamId: string, awayTeamId: string): { home: string[]; away: string[] } {
  const lines = (teamId: string) => {
    const order: string[] = [];
    const minutes = new Map<string, string[]>();
    for (const e of events.filter((x) => x.teamId === teamId)) {
      const name = (e.playerName ?? 'nepoznat strijelac') + (e.type === 'own_goal' ? ' (ag)' : '');
      if (!minutes.has(name)) { minutes.set(name, []); order.push(name); }
      if (e.minute !== null) minutes.get(name)!.push(fmtMinute(e.minute, e.addedMinute));
    }
    return order.map((n) => (minutes.get(n)!.length ? `${n} ${minutes.get(n)!.join(', ')}` : n));
  };
  return { home: lines(homeTeamId), away: lines(awayTeamId) };
}
