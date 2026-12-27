// Tanak API klijent. U razvoju Vite proxy prosljeđuje /api na backend (port 4100).
const BASE = import.meta.env.VITE_API_URL ?? '';

/** 'viewer' = obični korisnik (zadana uloga): pregled liga, rasporeda i rezultata, bez rezervacija. */
export type Role = 'organizer' | 'captain' | 'referee' | 'viewer';
export interface User { id: string; email: string; name: string; role: Role; notify_email?: boolean }

let token: string | null = localStorage.getItem('token');
let onUnauthorized: () => void = () => {};

export const setToken = (t: string | null) => {
  token = t;
  if (t) localStorage.setItem('token', t); else localStorage.removeItem('token');
};
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };

/**
 * Token iz poveznice na turnir koji se dijeli („preglednost: preko poveznice").
 * Drži se do kraja sesije preglednika i sam se dodaje zahtjevima za natjecanja i utakmice.
 */
let shareToken: string | null = sessionStorage.getItem('shareToken');
export const setShareToken = (t: string | null) => {
  shareToken = t;
  if (t) sessionStorage.setItem('shareToken', t); else sessionStorage.removeItem('shareToken');
};
const withShare = (path: string) => {
  if (!shareToken || path.includes('token=') || !/^\/(leagues|matches|players)\b/.test(path)) return path;
  return `${path}${path.includes('?') ? '&' : '?'}token=${encodeURIComponent(shareToken)}`;
};

export class ApiError extends Error {
  status: number; code?: string;
  constructor(status: number, message: string, code?: string) { super(message); this.status = status; this.code = code; }
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}/api${withShare(path)}`, {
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

/** Prilog (potvrda uplate) ide kao sirovo tijelo zahtjeva – vrsta datoteke je u Content-Type. */
export async function upload(path: string, file: File): Promise<void> {
  const res = await fetch(`${BASE}/api${path}?filename=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: file,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, data.error ?? 'Prilog nije spremljen.', data.code);
  }
}

/** Slika za stranicu turnira: šalje se sirova, a odgovor nosi adresu na kojoj se poslužuje. */
export async function uploadImage(path: string, file: File): Promise<LeagueImage> {
  const res = await fetch(`${BASE}/api${path}`, {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, res.status === 413 ? 'Slika je prevelika (najviše 3 MB).' : data.error ?? 'Slika nije spremljena.', data.code);
  }
  return data as LeagueImage;
}

/** Preuzimanje priloga uz Authorization zaglavlje (obični link ga ne nosi). */
export async function download(path: string, filename: string): Promise<void> {
  const res = await fetch(`${BASE}/api${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new ApiError(res.status, 'Prilog nije moguće preuzeti.');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

// ---- Tipovi odgovora ----
export interface Venue { id: string; name: string; kind: string; location: string | null; active: boolean; qr_token?: string }
export interface Team { id: string; name: string; captain_id: string | null; captain_name: string | null; player_count?: number }
export interface LeagueEdition { id: string; name: string; season: number; season_label: string | null; status: string }
/** Način igranja turnira. */
/** Captcha za registraciju: slika (SVG) i id koji se vraća uz prepisane znakove. */
export interface Captcha { id: string; svg: string; expiresInSec: number }
export interface CaptchaAnswer { captchaId: string; captchaAnswer: string }

export type LeagueFormat = 'league' | 'knockout' | 'hybrid';
/** Tko smije vidjeti turnir. */
export type Visibility = 'public' | 'private' | 'link';
export interface League {
  id: string; name: string; sport: string; points_win: number; points_draw: number; points_loss: number;
  rounds: 1 | 2; status: string; team_count?: number; match_count?: number; teams?: { id: string; name: string }[];
  /** Turnir vodi onaj tko ga je napravio; globalni organizator vodi sve. */
  owner_id: string | null; owner_name?: string | null; can_manage?: boolean;
  /** Vlastita prijava koja čeka odluku ili je prihvaćena (na isto natjecanje šalje se samo jedna). */
  my_application?: { id: string; status: 'pending' | 'approved'; team_name: string } | null;
  /** Smije li korisnik poslati prijavu (nema aktivne i nije potrošio sve pokušaje). */
  can_apply?: boolean;
  /** Vidi ga samo voditelj – iz njega se slaže poveznica za dijeljenje. */
  share_token?: string;
  visibility: Visibility;
  format: LeagueFormat; third_place: boolean; league_matches: number | null; knockout_teams: number | null;
  /** Koliko utakmica ligaške faze još nije odigrano (stiže uz detalje). */
  league_open?: number;
  /** Format ekipe: igrači u polju + vratar (10+1, 5+1, 5+0…). */
  outfield_players: number; has_goalkeeper: boolean;
  /** Uobičajeno trajanje utakmice (min); teren se zauzme za toliko kad se upiše samo početak. */
  match_minutes?: number;
  /** Kotizacija je opcionalna; fee_amount stiže iz baze kao numeric (string). */
  fee_enabled?: boolean; fee_amount?: number | string; fee_currency?: string; fee_note?: string | null;
  /**
   * Izdanje turnira: `season` je godina, a `series_id` veže izdanja istog turnira kroz godine
   * (po tome se prošlogodišnji turnir razlikuje od ovogodišnjeg).
   */
  series_id: string | null; series_name?: string | null; season: number; season_label: string | null;
  track_assists: boolean;
  /** Sva izdanja istog turnira (stiže uz detalje lige). */
  editions?: LeagueEdition[];
  /** Stranica turnira (stiže uz detalje): opis u ograničenom Markdownu, lokacija i naslovna slika. */
  page_md?: string | null; location_name?: string | null; location_url?: string | null; cover_image_id?: string | null;
}
export interface LeagueImage { id: string; url: string; mime_type: string; size_bytes: number; uploaded_at: string }
export interface LeaguePageData { page_md: string | null; location_name: string | null; location_url: string | null; cover_image_id: string | null }
export const imageSrc = (id: string) => `${BASE}/api/images/${id}`;
/** Putanja s poslužitelja (npr. /api/images/…) kao adresa za preglednik, i kad API nije na istoj adresi. */
export const apiUrl = (path: string) => (path.startsWith('/api/') ? `${BASE}${path}` : path);
/** Ciklus natjecanja s izdanjima po sezonama. */
export interface Series {
  id: string; name: string;
  editions: { id: string; name: string; season: number; seasonLabel: string | null; status: string }[];
}
export type FeeStatus = 'paid' | 'partial' | 'unpaid' | 'n/a';
export interface LeagueFees {
  feeEnabled: boolean; feeAmount: number; feeCurrency: string; feeNote: string | null;
  teams: { teamId: string; name: string; paid: number; paidAt: string | null; note: string | null; status: FeeStatus }[];
  summary: { expected: number; collected: number; outstanding: number; teamCount: number };
}
export interface Match {
  id: string; league_id: string; league_name: string; round: number;
  /** U eliminaciji se ekipa zna tek kad prethodna utakmica završi. */
  home_team_id: string | null; home_name: string | null; away_team_id: string | null; away_name: string | null;
  venue_id: string | null; venue_name: string | null; referee_id: string | null; referee_name: string | null;
  starts_at: string | null; ends_at: string | null; status: 'scheduled' | 'live' | 'finished';
  /**
   * Stvarni početak i kraj (s nadoknadom) – bilježe ih gumbi „Početak" i „Završi utakmicu".
   * Početak u budućnosti je najavljen: utakmica je još zakazana i sama krene u to vrijeme.
   */
  kickoff_at?: string | null; finished_at?: string | null;
  /** Kraj prvog i početak drugog poluvremena – po njima se računa minuta utakmice (i nadoknada). */
  halftime_at?: string | null; second_half_at?: string | null;
  /** Uobičajeno trajanje utakmice natjecanja: za toliko se zauzme teren kad se upiše samo početak. */
  match_minutes?: number;
  home_score: number | null; away_score: number | null;
  home_pens?: number | null; away_pens?: number | null;
  /** Mjesto u natjecanju: ligaška faza, eliminacija ili utakmica za 3. mjesto. */
  phase?: 'league' | 'knockout' | 'third_place';
  bracket_round?: number | null; slot?: number | null; label?: string | null;
  home_seed?: number | null; away_seed?: number | null;
  season?: number; season_label?: string | null; track_assists?: boolean; format?: LeagueFormat;
}

// ---- Ždrijeb eliminacije ----
export interface BracketMatch {
  id: string; round: number; bracketRound: number; slot: number; phase: 'knockout' | 'third_place';
  label: string | null; status: 'scheduled' | 'live' | 'finished';
  homeTeamId: string | null; homeName: string | null; awayTeamId: string | null; awayName: string | null;
  homeSeed: number | null; awaySeed: number | null;
  homeSourceId: string | null; awaySourceId: string | null;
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
export interface Booking {
  id: string; venueId: string; venueName: string; userId: string; teamId: string | null; matchId: string | null;
  title: string; start: string; end: string; checkedIn: boolean;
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
  /** Imena strijelaca po ekipama, spremna za prikaz uz rezultat. */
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
  team_id: string; team_name: string;
  applicant_id: string; applicant_name: string; applicant_email: string;
  contact_phone: string | null; note: string | null;
  status: ApplicationStatus; decision_note: string | null; decided_at: string | null; created_at: string;
  player_count: number;
  document_id: string | null; document_name: string | null; document_type: string | null; document_size: number | null;
}

export interface Equipment {
  id: string; name: string; category: string; quantity: number; status: 'ok' | 'damaged' | 'retired';
  venue_name: string | null; open_reports: number;
}
export interface DamageReport {
  id: string; description: string; severity: 'minor' | 'major' | 'unusable'; status: 'open' | 'resolved';
  created_at: string; equipment_id: string; equipment_name: string; reporter_name: string;
}

/** Obavijest iz zvonca; `link` je putanja web aplikacije. */
export interface Notification { id: string; kind: string; title: string; body: string; link: string | null; createdAt: string; read: boolean }
export interface Notifications { unread: number; items: Notification[] }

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
