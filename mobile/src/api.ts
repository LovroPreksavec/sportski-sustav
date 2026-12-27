import * as SecureStore from 'expo-secure-store';
import { API_URL } from './config';

/** 'viewer' = obični korisnik (zadana uloga): pregled liga, rasporeda i rezultata, bez rezervacija. */
export type Role = 'organizer' | 'captain' | 'referee' | 'viewer';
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
export const put = <T,>(p: string, b?: unknown) => api<T>('PUT', p, b ?? {});

/**
 * Prilog (potvrda uplate) putuje kao sirovo tijelo zahtjeva – vrsta datoteke je u Content-Type.
 * Datoteka s uređaja se čita kao blob preko njezinog file:// URI-ja.
 */
export async function uploadFile(path: string, uri: string, name: string, mimeType: string): Promise<void> {
  const blob = await (await fetch(uri)).blob();
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api${path}?filename=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { 'Content-Type': mimeType, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: blob,
    });
  } catch { throw new NetworkError('Nema veze s poslužiteljem.'); }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.error ?? 'Prilog nije spremljen.', data.code);
  }
}

export interface Match {
  id: string; league_name: string; round: number;
  /** U eliminaciji se ekipa zna tek kad prethodna utakmica završi. */
  home_name: string | null; away_name: string | null;
  home_team_id?: string | null; away_team_id?: string | null;
  venue_name: string | null; starts_at: string | null; ends_at: string | null;
  status: 'scheduled' | 'live' | 'finished'; home_score: number | null; away_score: number | null;
  home_pens?: number | null; away_pens?: number | null;
  referee_id: string | null;
  /** Stvarni početak i kraj (s nadoknadom) – bilježe ih gumbi „Početak" i „Završi utakmicu". */
  kickoff_at?: string | null; finished_at?: string | null;
  /** Kraj prvog i početak drugog poluvremena – po njima se računa minuta (i nadoknada). */
  halftime_at?: string | null; second_half_at?: string | null;
  /** Uobičajeno trajanje utakmice natjecanja (min). */
  match_minutes?: number;
  /** Smije li prijavljeni korisnik upisivati rezultat (voditelj natjecanja ili dodijeljeni sudac). */
  can_score?: boolean;
  /** Mjesto u natjecanju: ligaška faza, eliminacija ili utakmica za 3. mjesto. */
  phase?: 'league' | 'knockout' | 'third_place';
  bracket_round?: number | null; label?: string | null;
  home_seed?: number | null; away_seed?: number | null;
  home_source_role?: string | null; away_source_role?: string | null;
  season?: number; season_label?: string | null; track_assists?: boolean;
}
export interface Booking { id: string; venueId: string; venueName: string; title: string; start: string; end: string; matchId: string | null; checkedIn: boolean }
export interface Venue { id: string; name: string; kind: string; active: boolean }
export interface Equipment { id: string; name: string; category: string; status: 'ok' | 'damaged' | 'retired' }
export interface Watch { id: string; venueName: string; start: string; end: string }
/** Captcha za registraciju: slika (SVG) i id koji se vraća uz prepisane znakove. */
export interface Captcha { id: string; svg: string; expiresInSec: number }
export interface CaptchaAnswer { captchaId: string; captchaAnswer: string }

export interface LeagueEdition { id: string; name: string; season: number; season_label: string | null; status: string }
/** Način igranja turnira. */
export type LeagueFormat = 'league' | 'knockout' | 'hybrid';
/** Tko smije vidjeti turnir. */
export type Visibility = 'public' | 'private' | 'link';
export interface League {
  id: string; name: string; sport: string; status: 'draft' | 'active' | 'finished';
  points_win: number; points_draw: number; points_loss: number; rounds: number;
  team_count?: number; match_count?: number;
  /** Format ekipe: igrači u polju + vratar (10+1, 5+1, 5+0…). */
  outfield_players: number; has_goalkeeper: boolean;
  /** Kotizacija je opcionalna; iznos stiže iz baze kao numeric (string). */
  fee_enabled?: boolean; fee_amount?: number | string; fee_currency?: string; fee_note?: string | null;
  /** Izdanje turnira: sezona (godina) i ciklus koji veže izdanja istog turnira kroz godine. */
  series_id: string | null; series_name?: string | null; season: number; season_label: string | null;
  track_assists: boolean;
  editions?: LeagueEdition[];
  /** Turnir vodi onaj tko ga je napravio; globalni organizator vodi sve. */
  owner_id: string | null; owner_name?: string | null; can_manage?: boolean;
  /** Vlastita prijava koja čeka odluku ili je prihvaćena (na isto natjecanje šalje se samo jedna). */
  my_application?: { id: string; status: 'pending' | 'approved'; team_name: string } | null;
  /** Smije li korisnik poslati prijavu (nema aktivne i nije potrošio sve pokušaje). */
  can_apply?: boolean;
  share_token?: string;
  visibility: Visibility;
  format: LeagueFormat; third_place: boolean; league_matches: number | null; knockout_teams: number | null;
  /** Koliko utakmica ligaške faze još nije odigrano (stiže uz detalje). */
  league_open?: number;
  /** Stranica turnira (stiže uz detalje): opis u ograničenom Markdownu, lokacija i naslovna slika. */
  page_md?: string | null; location_name?: string | null; location_url?: string | null; cover_image_id?: string | null;
}

/** Adresa slike ili druge datoteke s poslužitelja (npr. /api/images/…) za <Image>. */
export const apiUrl = (path: string) => (path.startsWith('/api/') ? `${API_URL}${path}` : path);
export const imageSrc = (id: string) => `${API_URL}/api/images/${id}`;

// ---- Ždrijeb eliminacije ----
export interface BracketMatch {
  id: string; round: number; bracketRound: number; slot: number; phase: 'knockout' | 'third_place';
  label: string | null; status: 'scheduled' | 'live' | 'finished';
  homeTeamId: string | null; homeName: string | null; awayTeamId: string | null; awayName: string | null;
  homeSeed: number | null; awaySeed: number | null;
  homeSourceRole: string | null; awaySourceRole: string | null;
  homeScore: number | null; awayScore: number | null; homePens: number | null; awayPens: number | null;
  startsAt: string | null; venueName: string | null;
  winnerTeamId: string | null;
  /** Odigrano, a pobjednika nema – treba upisati jedanaesterce. */
  needsWinner: boolean;
}
export interface BracketView {
  rounds: { bracketRound: number; label: string; matches: BracketMatch[] }[];
  thirdPlace: BracketMatch | null;
  champion: { teamId: string; name: string | null } | null;
  thirdPlaceTeam: { teamId: string; name: string | null } | null;
}
export interface Standing {
  teamId: string; name: string; played: number; won: number; drawn: number; lost: number;
  goalsFor: number; goalsAgainst: number; goalDiff: number; points: number;
}

// ---- Sastav ekipe i formacija ----
export type Position = 'GK' | 'DEF' | 'MID' | 'FWD';
export interface Player {
  id: string; name: string; position: Position; shirtNumber: number | null; starter: boolean;
  /** Mjesto unutar linije slijeva nadesno (ili na klupi); null = nije složeno, ide iza složenih. */
  order?: number | null;
}
export interface Formation {
  label: string; lines: { position: Position; count: number }[];
  goalkeepers: number; outfield: number; format: string; valid: boolean; problems: string[];
}
export interface Team { id: string; name: string; captain_id: string | null; captain_name: string | null; player_count?: number }
export interface TeamLeague { id: string; name: string; sport: string; status: string; outfield_players: number; has_goalkeeper: boolean }
export interface TeamDetail {
  id: string; name: string; captain_id: string | null; captain_name: string | null; canManage: boolean;
  leagues: TeamLeague[]; league: TeamLeague | null; players: Player[]; formation: Formation;
}

// ---- Tijek utakmice (golovi i asistencije) i statistika ----
export type MatchEventType = 'goal' | 'own_goal';
export interface MatchEvent {
  id: string; type: MatchEventType;
  /** Ekipa kojoj gol ulazi u rezultat (kod autogola je to protivnik strijelca). */
  teamId: string; minute: number | null;
  /** Sudačka nadoknada: 45+2 je minute 45, addedMinute 2. */
  addedMinute?: number | null;
  playerId: string | null; playerName: string | null;
  assistPlayerId: string | null; assistName: string | null;
  note: string | null; createdAt: string;
}
export interface MatchPlayerStat {
  playerId: string; playerName: string; shirtNumber: number | null;
  teamId: string; side: 'home' | 'away'; goals: number; assists: number; ownGoals: number;
}
/** Ekipa u utakmici; u eliminaciji se možda još ne zna tko igra. */
export interface MatchSide { id: string | null; name: string | null; players: Player[] }
export interface MatchEvents {
  match: Match; canEdit: boolean; trackAssists: boolean;
  /** Početak, kraj i rezultat: voditelj natjecanja ili dodijeljeni sudac. */
  canScore: boolean;
  events: MatchEvent[];
  teams: { home: MatchSide; away: MatchSide };
  stats: MatchPlayerStat[];
  scorers: { home: string[]; away: string[] };
  score: {
    fromEvents: { home: number; away: number };
    recorded: { home: number; away: number } | null;
    /** Poklapa li se upisani rezultat sa zabilježenim golovima. */
    matches: boolean;
  };
}
export interface ScorerRow {
  playerId: string; playerName: string; shirtNumber: number | null;
  teamId: string | null; teamName: string | null;
  goals: number; assists: number; ownGoals: number; matches: number;
}
export interface LeagueScorers {
  leagueId: string; leagueName: string; season: number; seasonLabel: string | null;
  trackAssists: boolean; rows: ScorerRow[];
}
/** Učinak igrača u jednom izdanju turnira. */
export interface PlayerSeason {
  leagueId: string; leagueName: string; sport: string; status: string;
  season: number; seasonLabel: string | null; seriesId: string | null; seriesName: string | null;
  goals: number; assists: number; ownGoals: number; matches: number;
}
export interface PlayerStats {
  player: { id: string; name: string; position: Position; shirtNumber: number | null; starter: boolean; teamId: string; teamName: string };
  seasons: PlayerSeason[];
  totals: { goals: number; assists: number; ownGoals: number; matches: number; editions: number };
}

// ---- Prijave ekipa na natjecanje ----
export type ApplicationStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';
export interface TeamApplication {
  id: string; league_id: string; league_name: string;
  fee_enabled: boolean; fee_amount: number; fee_currency: string;
  team_id: string; team_name: string; applicant_id: string; applicant_name: string;
  contact_phone: string | null; note: string | null;
  status: ApplicationStatus; decision_note: string | null; decided_at: string | null; created_at: string;
  player_count: number; document_id: string | null; document_name: string | null;
}

/** Obavijest iz zvonca; `link` je putanja web aplikacije (mobitel je prevodi u ekran). */
export interface AppNotification { id: string; kind: string; title: string; body: string; link: string | null; createdAt: string; read: boolean }
export interface Notifications { unread: number; items: AppNotification[] }

/** Utakmica izvan turnira. */
export type GameStatus = 'invited' | 'accepted' | 'declined';
export interface Game {
  id: string; title: string; sport: string; startsAt: string; durationMin: number; place: string; hasLocation: boolean;
  playersNeeded: number; accepted: number; spotsLeft: number; note: string | null; openNearby: boolean;
  status: 'open' | 'cancelled'; ended: boolean; organizerName: string; isOrganizer: boolean;
  myStatus: GameStatus | null; distanceKm: number | null; shareUrl: string | null; nearbySendsLeft: number | null;
  players?: { id: string; name: string; status: GameStatus; source: 'direct' | 'nearby' | 'link' | 'self' }[];
}
export interface GameLists { mine: Game[]; invited: Game[]; nearby: Game[] }
export interface Availability { availableUntil: string | null; invitable: boolean; hasLocation: boolean }
export interface Person { id: string; name: string; available: boolean }
