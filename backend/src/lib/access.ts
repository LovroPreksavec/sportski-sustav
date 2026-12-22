import type { RequestHandler } from 'express';
import { pool } from '../db.js';
import { HttpError } from './errors.js';
import type { AuthUser } from './auth.js';

/**
 * Tko smije vidjeti i voditi pojedino natjecanje.
 *
 * Turnir vodi njegov vlasnik (onaj tko ga je stvorio) – i to samo njega; globalni organizator vodi sve.
 * Tako obični korisnik može napraviti vlastiti turnir, a da nigdje drugdje ne dobije ovlasti.
 *
 * Preglednost:
 *  - `public`  – vidi ga svatko,
 *  - `link`    – nije na popisu, ali ga otvara tko ima poveznicu s tokenom,
 *  - `private` – samo voditelj i sudionici (kapetani prijavljenih ekipa, prijavitelji i suci).
 */
export type Visibility = 'public' | 'private' | 'link';
export type LeagueFormat = 'league' | 'knockout' | 'hybrid';

export interface LeagueAccess {
  id: string;
  name: string;
  ownerId: string | null;
  visibility: Visibility;
  format: LeagueFormat;
  /** Tajni token za dijeljenje; prosljeđuje se samo voditelju. */
  shareToken: string;
  canManage: boolean;
}

declare module 'express-serve-static-core' {
  interface Request { league?: LeagueAccess }
}

/** Sudionik natjecanja: kapetan prijavljene ekipe, prijavitelj ili dodijeljeni sudac. */
async function isParticipant(leagueId: string, userId: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT EXISTS (
       SELECT 1 FROM league_teams lt JOIN teams t ON t.id = lt.team_id
        WHERE lt.league_id = $1 AND t.captain_id = $2
       UNION ALL
       SELECT 1 FROM team_applications a WHERE a.league_id = $1 AND a.applicant_id = $2
       UNION ALL
       SELECT 1 FROM matches m WHERE m.league_id = $1 AND m.referee_id = $2
     ) AS ok`, [leagueId, userId]);
  return rows[0].ok as boolean;
}

/**
 * Pristup natjecanju. Nedostupno natjecanje vraća 404, a ne 403 – privatni turnir ne odaje
 * ni to da postoji.
 */
export async function leagueAccessFor(leagueId: string, user: AuthUser, token?: string): Promise<LeagueAccess> {
  const { rows } = await pool.query(
    'SELECT id, name, owner_id, visibility, format, share_token FROM leagues WHERE id = $1', [leagueId]);
  const l = rows[0];
  if (!l) throw new HttpError(404, 'Natjecanje ne postoji.');
  const canManage = user.role === 'organizer' || (!!l.owner_id && l.owner_id === user.id);
  const access: LeagueAccess = {
    id: l.id, name: l.name, ownerId: l.owner_id, visibility: l.visibility, format: l.format,
    shareToken: l.share_token, canManage,
  };
  if (canManage || l.visibility === 'public') return access;
  if (l.visibility === 'link' && token && token === l.share_token) return access;
  if (await isParticipant(leagueId, user.id)) return access;
  throw new HttpError(404, 'Natjecanje ne postoji ili vam nije dostupno.', 'LEAGUE_NOT_VISIBLE');
}

const tokenOf = (q: unknown) => (typeof (q as { token?: unknown })?.token === 'string' ? (q as { token: string }).token : undefined);

/** Provjera pristupa za sve rute pod /leagues/:id. Rezultat ostaje u `req.league`. */
export const leagueAccess: RequestHandler = (req, _res, next) => {
  leagueAccessFor(String(req.params.id), req.user!, tokenOf(req.query))
    .then((l) => { req.league = l; next(); })
    .catch(next);
};

/** Isto, ali za rute pod /matches/:id – natjecanje se nađe preko utakmice. */
export const matchAccess: RequestHandler = (req, _res, next) => {
  pool.query('SELECT league_id FROM matches WHERE id = $1', [req.params.id])
    .then(({ rows }) => {
      if (!rows[0]) throw new HttpError(404, 'Utakmica ne postoji.');
      return leagueAccessFor(rows[0].league_id, req.user!, tokenOf(req.query));
    })
    .then((l) => { req.league = l; next(); })
    .catch(next);
};

/** Radnje koje mijenjaju natjecanje smije samo njegov voditelj. */
export const requireLeagueManager: RequestHandler = (req, _res, next) =>
  req.league?.canManage
    ? next()
    : next(new HttpError(403, 'Ovo natjecanje vodi njegov organizator.', 'NOT_LEAGUE_MANAGER'));

/**
 * Uvjet za popise: natjecanja koja korisnik smije vidjeti.
 * Zadano $1 = id korisnika, $2 = je li globalni organizator; upitu s drugim redoslijedom
 * parametara se mjesta proslijede.
 *
 * Natjecanje „preko poveznice" prolazi samo onima koji su mu voditelj ili sudionik – posjetitelju
 * s poveznicom ga otvara `leagueAccessFor` uz token, ali na popisima se ne pojavljuje.
 */
export const visibleLeagues = (user = '$1', organizer = '$2') => `(
  ${organizer}::boolean OR l.visibility = 'public' OR l.owner_id = ${user}::uuid
  OR EXISTS (SELECT 1 FROM league_teams lt JOIN teams t ON t.id = lt.team_id
              WHERE lt.league_id = l.id AND t.captain_id = ${user}::uuid)
  OR EXISTS (SELECT 1 FROM team_applications a WHERE a.league_id = l.id AND a.applicant_id = ${user}::uuid)
  OR EXISTS (SELECT 1 FROM matches mm WHERE mm.league_id = l.id AND mm.referee_id = ${user}::uuid)
)`;

/** Uobičajeni oblik uvjeta ($1 = korisnik, $2 = organizator). */
export const VISIBLE_LEAGUES = visibleLeagues();
