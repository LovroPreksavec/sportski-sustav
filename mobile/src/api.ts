import * as SecureStore from 'expo-secure-store';
import { API_URL } from './config';

export type Role = 'organizer' | 'captain' | 'referee';
export interface User { id: string; email: string; name: string; role: Role; notify_email?: boolean }

const TOKEN_KEY = 'auth_token';
let token: string | null = null;
let onUnauthorized: () => void = () => {};

export const loadToken = async () => (token = await SecureStore.getItemAsync(TOKEN_KEY));
export const setToken = async (t: string | null) => {
  token = t;
  if (t) await SecureStore.setItemAsync(TOKEN_KEY, t); else await SecureStore.deleteItemAsync(TOKEN_KEY);
};
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}
/** Mrežna greška (nema veze s poslužiteljem) – razlikuje se od odgovora poslužitelja s greškom. */
export class NetworkError extends Error {}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new NetworkError('Nema veze s poslužiteljem.');
  }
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
export const patch = <T,>(p: string, b?: unknown) => api<T>('PATCH', p, b ?? {});
export const del = (p: string) => api<void>('DELETE', p);

export interface Match {
  id: string; league_name: string; round: number; home_name: string; away_name: string;
  venue_name: string | null; starts_at: string | null; ends_at: string | null;
  status: 'scheduled' | 'live' | 'finished'; home_score: number | null; away_score: number | null;
  referee_id: string | null;
}
export interface Booking { id: string; venueId: string; venueName: string; title: string; start: string; end: string; matchId: string | null; checkedIn: boolean }
export interface Venue { id: string; name: string; kind: string; active: boolean }
export interface Equipment { id: string; name: string; category: string; status: 'ok' | 'damaged' | 'retired' }
export interface Watch { id: string; venueName: string; start: string; end: string }
