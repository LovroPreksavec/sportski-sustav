import { useEffect, useState } from 'react';
import type { Match } from './api';
import { useTheme } from './theme';
import { T } from './ui';

/**
 * Sat utakmice: minuta (i sudačka nadoknada) iz zabilježenog početka i poluvremena, te najavljeni početak.
 * Ista pravila kao na webu.
 */

/** Minuta gola kao na semaforu: 23', 45+2'. */
export const fmtMinute = (minute: number, added?: number | null) => `${minute}${added ? `+${added}` : ''}'`;

/** Minuta upisana kao "23" ili "45+2" (nadoknada). Prazno = null, neispravno = undefined. */
export function parseMinute(v: string): { minute: number; addedMinute: number | null } | null | undefined {
  const s = v.trim().replace(/'$/, '');
  if (!s) return null;
  const m = /^(\d{1,3})\s*(?:\+\s*(\d{1,2}))?$/.exec(s);
  if (!m) return undefined;
  const minute = Number(m[1]), added = m[2] ? Number(m[2]) : null;
  if (minute > 200 || (added !== null && (added < 1 || added > 30))) return undefined;
  return { minute, addedMinute: added };
}

type ClockMatch = Pick<Match, 'status' | 'kickoff_at' | 'halftime_at' | 'second_half_at' | 'match_minutes'>;

/** U tijeku – i najavljena kojoj je početak upravo došao (prije nego je poslužitelj prebaci). */
export const isLive = (m: ClockMatch, now = Date.now()) =>
  m.status === 'live' || (m.status === 'scheduled' && !!m.kickoff_at && +new Date(m.kickoff_at) <= now);

/** Trenutna minuta: prva je 1', nakon isteka poluvremena broji se nadoknada (45+2'), drugo kreće od 46'. */
export function liveMinute(m: ClockMatch, now = Date.now()): { minute: number; added: number | null } | 'halftime' | null {
  if (!isLive(m, now) || !m.kickoff_at) return null;
  const half = Math.floor((m.match_minutes ?? 90) / 2);
  const since = (iso: string) => Math.max(1, Math.floor((now - +new Date(iso)) / 60_000) + 1);
  if (m.second_half_at) {
    const t = half + since(m.second_half_at);
    return t > 2 * half ? { minute: 2 * half, added: t - 2 * half } : { minute: t, added: null };
  }
  if (m.halftime_at) return 'halftime';
  const t = since(m.kickoff_at);
  return t > half ? { minute: half, added: t - half } : { minute: t, added: null };
}

/** Minuta za polje unosa ("45+2"), nadoknada najviše 30 – koliko prima poslužitelj. */
export const minuteInput = (x: ReturnType<typeof liveMinute>) =>
  x && x !== 'halftime' ? `${x.minute}${x.added ? `+${Math.min(x.added, 30)}` : ''}` : '';

export const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('hr-HR', { hour: '2-digit', minute: '2-digit' });
/** Najavljeni početak: "u 18:15" danas, inače dan i sat. */
export const fmtKickoff = (iso: string) => new Date(iso).toDateString() === new Date().toDateString()
  ? `u ${hhmm(iso)}`
  : new Date(iso).toLocaleString('hr-HR', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Trenutno vrijeme koje se osvježava (za minutu koja teče). */
export function useNow(ms = 15000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** Oznaka za popise: "● UŽIVO · 45+2'", "● UŽIVO · poluvrijeme" ili "Počinje u 18:15". */
export function LiveTag({ m }: { m: ClockMatch }) {
  const { p } = useTheme();
  const now = useNow(30000);
  if (isLive(m, now)) {
    const x = liveMinute(m, now);
    return <T bold style={{ color: p.danger }}>● UŽIVO{x ? ` · ${x === 'halftime' ? 'poluvrijeme' : fmtMinute(x.minute, x.added)}` : ''}</T>;
  }
  if (m.status === 'scheduled' && m.kickoff_at) return <T bold style={{ color: p.accent }}>Počinje {fmtKickoff(m.kickoff_at)}</T>;
  return null;
}
