// Tanak API klijent. U razvoju Vite proxy prosljeđuje /api na backend (port 4100).
const BASE = import.meta.env.VITE_API_URL ?? '';

export type Role = 'organizer' | 'captain' | 'referee';
export interface User { id: string; email: string; name: string; role: Role; notify_email?: boolean }

let token: string | null = localStorage.getItem('token');
let onUnauthorized: () => void = () => {};

export const setToken = (t: string | null) => {
  token = t;
  if (t) localStorage.setItem('token', t); else localStorage.removeItem('token');
};
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };

export class ApiError extends Error {
  status: number; code?: string;
  constructor(status: number, message: string, code?: string) { super(message); this.status = status; this.code = code; }
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized();
    throw new ApiError(res.status, data.error ?? 'Došlo je do greške.', data.code);
  }
  return data as T;
}

export const get = <T,>(p: string) => api<T>('GET', p);
export const post = <T,>(p: string, b?: unknown) => api<T>('POST', p, b ?? {});
export const put = <T,>(p: string, b?: unknown) => api<T>('PUT', p, b ?? {});
export const patch = <T,>(p: string, b?: unknown) => api<T>('PATCH', p, b ?? {});
export const del = (p: string) => api<void>('DELETE', p);

// ---- Tipovi odgovora ----
export interface Venue { id: string; name: string; kind: string; location: string | null; active: boolean; qr_token?: string }
export interface Team { id: string; name: string; captain_id: string | null; captain_name: string | null }
export interface League {
  id: string; name: string; sport: string; points_win: number; points_draw: number; points_loss: number;
  rounds: 1 | 2; status: string; team_count?: number; match_count?: number; teams?: { id: string; name: string }[];
  /** Kotizacija je opcionalna; fee_amount stiže iz baze kao numeric (string). */
  fee_enabled?: boolean; fee_amount?: number | string; fee_currency?: string; fee_note?: string | null;
}
export type FeeStatus = 'paid' | 'partial' | 'unpaid' | 'n/a';
export interface LeagueFees {
  feeEnabled: boolean; feeAmount: number; feeCurrency: string; feeNote: string | null;
  teams: { teamId: string; name: string; paid: number; paidAt: string | null; note: string | null; status: FeeStatus }[];
  summary: { expected: number; collected: number; outstanding: number; teamCount: number };
}
export interface Match {
  id: string; league_id: string; league_name: string; round: number;
  home_team_id: string; home_name: string; away_team_id: string; away_name: string;
  venue_id: string | null; venue_name: string | null; referee_id: string | null; referee_name: string | null;
  starts_at: string | null; ends_at: string | null; status: 'scheduled' | 'live' | 'finished';
  home_score: number | null; away_score: number | null;
}
export interface Standing {
  teamId: string; name: string; played: number; won: number; drawn: number; lost: number;
  goalsFor: number; goalsAgainst: number; goalDiff: number; points: number;
}
export interface Booking {
  id: string; venueId: string; venueName: string; userId: string; teamId: string | null; matchId: string | null;
  title: string; start: string; end: string; checkedIn: boolean;
}
export interface Equipment {
  id: string; name: string; category: string; quantity: number; status: 'ok' | 'damaged' | 'retired';
  venue_name: string | null; open_reports: number;
}
export interface DamageReport {
  id: string; description: string; severity: 'minor' | 'major' | 'unusable'; status: 'open' | 'resolved';
  created_at: string; equipment_id: string; equipment_name: string; reporter_name: string;
}
