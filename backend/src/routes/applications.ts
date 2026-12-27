import { Router, raw } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { pool, tx } from '../db.js';
import { HttpError, wrap } from '../lib/errors.js';
import { requireAuth, type AuthUser } from '../lib/auth.js';
import { leagueAccessFor } from '../lib/access.js';
import { applicationDecisionMail, applicationReceivedMail, queueMail } from '../lib/mail.js';
import { notifyUsers } from '../lib/notify.js';
import { config } from '../config.js';

export const applications = Router();
applications.use(requireAuth);

/** Najveća veličina priloga (potvrda uplate). Sadržaj se čuva u bazi, pa ne smije biti velik. */
const MAX_DOC_BYTES = 5 * 1024 * 1024;
const DOC_TYPES: Record<string, string> = {
  'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic',
};
const MAX_ROSTER = 30;
/**
 * Koliko puta jedan korisnik smije poslati prijavu na isto natjecanje (uključujući povučene i odbijene).
 * Aktivna (na čekanju ili prihvaćena) smije biti samo jedna; ponovni pokušaj nakon odbijanja je dopušten,
 * ali ne beskonačno – inače bi se krug "prijavi → povuci" mogao vrtjeti i zatrpati voditelja mailovima.
 */
export const MAX_APPLICATIONS_PER_LEAGUE = 3;

/** Prijave jednog korisnika na sva natjecanja zajedno (svaka nova prijava može stvoriti i novu ekipu). */
const applyLimiter = rateLimit({
  windowMs: 60 * 60_000, limit: config.applicationLimitPerHour, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => req.user!.id,
  message: { error: 'Poslao si previše prijava u kratkom vremenu. Pokušaj ponovno za sat vremena.', code: 'RATE_LIMITED' },
});

const rosterItem = z.object({
  name: z.string().min(2).max(80),
  position: z.enum(['GK', 'DEF', 'MID', 'FWD']).default('MID'),
  shirtNumber: z.number().int().min(1).max(99).nullish(),
  starter: z.boolean().default(true),
});

const SELECT_APPLICATION = `
  SELECT a.id, a.league_id, l.name AS league_name, l.owner_id AS league_owner_id, l.fee_enabled, l.fee_amount::float8 AS fee_amount, l.fee_currency,
         a.team_id, t.name AS team_name, a.applicant_id, u.name AS applicant_name, u.email AS applicant_email,
         a.contact_phone, a.note, a.status, a.decision_note, a.decided_at, a.created_at,
         (SELECT count(*) FROM players p WHERE p.team_id = a.team_id)::int AS player_count,
         d.id AS document_id, d.filename AS document_name, d.mime_type AS document_type, d.size_bytes AS document_size
    FROM team_applications a
    JOIN leagues l ON l.id = a.league_id
    JOIN teams t ON t.id = a.team_id
    JOIN users u ON u.id = a.applicant_id
    LEFT JOIN application_documents d ON d.application_id = a.id`;

/** Voditelj natjecanja: globalni organizator ili vlasnik tog turnira. */
const managesLeague = (user: AuthUser, ownerId: string | null) =>
  user.role === 'organizer' || (!!ownerId && ownerId === user.id);

/** Prijavu vidi onaj tko ju je poslao, kapetan prijavljene ekipe i voditelj natjecanja. */
async function loadApplication(id: string, user: AuthUser) {
  const { rows } = await pool.query(
    `${SELECT_APPLICATION} WHERE a.id = $1`, [id]);
  const a = rows[0];
  if (!a) throw new HttpError(404, 'Prijava ne postoji.');
  if (!managesLeague(user, a.league_owner_id) && a.applicant_id !== user.id) {
    const captain = await pool.query('SELECT 1 FROM teams WHERE id = $1 AND captain_id = $2', [a.team_id, user.id]);
    if (!captain.rowCount) throw new HttpError(403, 'Ovu prijavu ne možete vidjeti.');
  }
  return a;
}

/** O prijavi odlučuje voditelj natjecanja. Vraća prijavu zaključanu za izmjenu. */
async function lockForDecision(c: PoolClient, id: string, user: AuthUser) {
  const { rows } = await c.query(
    `SELECT a.id, a.league_id, a.team_id, a.applicant_id, a.status, t.name AS team_name, l.name AS league_name, l.owner_id,
            u.name AS applicant_name, u.email AS applicant_email, u.notify_email
       FROM team_applications a
       JOIN teams t ON t.id = a.team_id
       JOIN leagues l ON l.id = a.league_id
       JOIN users u ON u.id = a.applicant_id
      WHERE a.id = $1 FOR UPDATE OF a`, [id]);
  const a = rows[0];
  if (!a) throw new HttpError(404, 'Prijava ne postoji.');
  if (!managesLeague(user, a.owner_id)) {
    throw new HttpError(403, 'Ovo natjecanje vodi njegov organizator.', 'NOT_LEAGUE_MANAGER');
  }
  if (a.status !== 'pending') throw new HttpError(409, 'Prijava je već riješena.');
  return a;
}

/** Ekipa iz prijave: postojeća (kapetan je prijavljuje) ili nova, koju prijavitelj odmah vodi. */
async function resolveTeam(c: PoolClient, user: AuthUser, teamId: string | null | undefined, teamName: string | undefined) {
  if (teamId) {
    const { rows } = await c.query('SELECT id, name, captain_id FROM teams WHERE id = $1', [teamId]);
    if (!rows[0]) throw new HttpError(404, 'Ekipa ne postoji.');
    if (user.role !== 'organizer' && rows[0].captain_id !== user.id) {
      throw new HttpError(403, 'Prijaviti možete samo ekipu kojoj ste kapetan.');
    }
    return rows[0];
  }
  if (!teamName) throw new HttpError(400, 'Upišite naziv ekipe ili odaberite postojeću.');
  try {
    const { rows } = await c.query(
      'INSERT INTO teams(name, captain_id) VALUES ($1,$2) RETURNING id, name, captain_id', [teamName, user.id]);
    return rows[0];
  } catch (e) {
    if ((e as { code?: string }).code === '23505') {
      throw new HttpError(409, `Ekipa "${teamName}" već postoji. Ako je to tvoja ekipa, neka je prijavi njezin kapetan.`, 'TEAM_EXISTS');
    }
    throw e;
  }
}

/** Prijava ekipe na natjecanje. Prijavitelj odmah postaje kapetan te ekipe. */
applications.post('/', applyLimiter, wrap(async (req, res) => {
  const b = z.object({
    leagueId: z.string().uuid(),
    teamId: z.string().uuid().nullish(),
    teamName: z.string().min(2).max(80).trim().optional(),
    contactPhone: z.string().max(40).nullish(),
    note: z.string().max(500).nullish(),
    roster: z.array(rosterItem).max(MAX_ROSTER).default([]),
  }).parse(req.body);
  const token = z.object({ token: z.string().max(100).optional() }).parse(req.query).token;
  const user = req.user!;
  // Na privatni turnir se ne prijavljuje tko ga ne smije ni vidjeti; poveznica vrijedi kao pozivnica.
  await leagueAccessFor(b.leagueId, user, token);

  const created = await tx(async (c) => {
    const l = (await c.query('SELECT id, name, status, owner_id FROM leagues WHERE id = $1', [b.leagueId])).rows[0];
    if (!l) throw new HttpError(404, 'Natjecanje ne postoji.');
    if (l.status === 'finished') throw new HttpError(409, 'Natjecanje je završeno, prijave više nisu moguće.');
    if ((await c.query('SELECT 1 FROM matches WHERE league_id = $1 LIMIT 1', [b.leagueId])).rowCount) {
      throw new HttpError(409, 'Raspored je već generiran, prijave su zatvorene.', 'APPLICATIONS_CLOSED');
    }

    // Jedna prijava po korisniku. Zaključan redak korisnika serijalizira njegove istodobne prijave,
    // pa ni dva paralelna zahtjeva ne mogu proći oba. Provjera ide prije stvaranja ekipe i sastava.
    await c.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    const mine = (await c.query(
      `SELECT a.status, t.name AS team_name FROM team_applications a JOIN teams t ON t.id = a.team_id
        WHERE a.league_id = $1 AND a.applicant_id = $2 ORDER BY a.created_at DESC`, [b.leagueId, user.id])).rows;
    const active = mine.find((a) => a.status === 'pending' || a.status === 'approved');
    if (active) {
      throw new HttpError(409, active.status === 'approved'
        ? `Tvoja ekipa "${active.team_name}" je već u ovom natjecanju. Na isto natjecanje se šalje samo jedna prijava.`
        : `Već imaš prijavu na ovo natjecanje (ekipa "${active.team_name}") koja čeka odluku. Na isto natjecanje se šalje samo jedna prijava.`,
      'ALREADY_APPLIED');
    }
    if (mine.length >= MAX_APPLICATIONS_PER_LEAGUE) {
      throw new HttpError(409, `Na ovo natjecanje si već poslao ${mine.length} prijave. Za novi pokušaj se javi organizatoru.`, 'APPLICATION_LIMIT');
    }

    const team = await resolveTeam(c, user, b.teamId, b.teamName);
    // Nova ekipa bez kapetana (npr. organizator ju je ranije unio) dobiva prijavitelja za kapetana.
    if (!team.captain_id) await c.query('UPDATE teams SET captain_id = $2 WHERE id = $1', [team.id, user.id]);
    // Obični korisnik koji je prijavio ekipu od sada je kapetan; organizatoru i sucu uloga ostaje.
    if (user.role === 'viewer') await c.query(`UPDATE users SET role = 'captain' WHERE id = $1`, [user.id]);

    if (b.roster.length) {
      const existing = (await c.query('SELECT count(*)::int AS n FROM players WHERE team_id = $1', [team.id])).rows[0].n;
      if (existing + b.roster.length > MAX_ROSTER) throw new HttpError(400, `Ekipa može imati najviše ${MAX_ROSTER} igrača.`);
      for (const p of b.roster) {
        await c.query(
          'INSERT INTO players(team_id, name, position, shirt_number, starter) VALUES ($1,$2,$3,$4,$5)',
          [team.id, p.name.trim(), p.position, p.shirtNumber ?? null, p.starter]);
      }
    }

    try {
      const { rows } = await c.query(
        `INSERT INTO team_applications(league_id, team_id, applicant_id, contact_phone, note)
         VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [b.leagueId, team.id, user.id, b.contactPhone ?? null, b.note ?? null]);
      return {
        id: rows[0].id as string, teamName: team.name as string,
        leagueName: l.name as string, ownerId: l.owner_id as string | null,
      };
    } catch (e) {
      if ((e as { code?: string }).code === '23505') {
        throw new HttpError(409, 'Ova ekipa je već prijavljena na to natjecanje.', 'ALREADY_APPLIED');
      }
      throw e;
    }
  });

  const { rows } = await pool.query(`${SELECT_APPLICATION} WHERE a.id = $1`, [created.id]);
  res.status(201).json(rows[0]);
  notifyOrganizers({ ...created, leagueId: b.leagueId }).catch((e) => console.warn('Obavijest:', e));
}));

/** Javi da je stigla prijava: vlasniku turnira i globalnim organizatorima (onima koji žele mailove). */
async function notifyOrganizers(a: { teamName: string; leagueName: string; leagueId: string; ownerId: string | null }) {
  const { rows } = await pool.query(
    `SELECT id, name, email, notify_email AND email_verified_at IS NOT NULL AS wants_mail FROM users
      WHERE (role = 'organizer' OR id = $1::uuid) AND deleted_at IS NULL`, [a.ownerId]);
  for (const o of rows) if (o.wants_mail) queueMail(applicationReceivedMail(o.email, o.name, a.teamName, a.leagueName));
  await notifyUsers(rows.map((o) => o.id), {
    kind: 'application', title: 'Nova prijava ekipe', body: `${a.teamName} se prijavila na ${a.leagueName}.`,
    link: `/lige/${a.leagueId}`,
  });
}

/** Odluka o prijavi: zvonce/push prijavitelju (mail ide zasebno, ako ga želi). */
function notifyDecision(a: { applicant_id: string; league_id: string; team_name: string; league_name: string }, approved: boolean) {
  notifyUsers([a.applicant_id], {
    kind: 'application_decision',
    title: approved ? 'Prijava je prihvaćena' : 'Prijava je odbijena',
    body: `${a.team_name} – ${a.league_name}`,
    link: `/lige/${a.league_id}`,
  }).catch((e) => console.warn('Obavijest:', e));
}

/** Popis prijava: organizator vidi sve, vlasnik turnira prijave svojih turnira, ostali svoje. */
applications.get('/', wrap(async (req, res) => {
  const q = z.object({
    leagueId: z.string().uuid().optional(),
    status: z.enum(['pending', 'approved', 'rejected', 'withdrawn']).optional(),
  }).parse(req.query);
  const mine = req.user!.role !== 'organizer';
  const { rows } = await pool.query(
    `${SELECT_APPLICATION}
      WHERE ($1::uuid IS NULL OR a.league_id = $1)
        AND ($2::text IS NULL OR a.status = $2)
        AND (NOT $3::boolean OR a.applicant_id = $4 OR t.captain_id = $4 OR l.owner_id = $4)
      ORDER BY a.created_at DESC LIMIT 300`,
    [q.leagueId ?? null, q.status ?? null, mine, req.user!.id]);
  res.json(rows);
}));

applications.get('/:id', wrap(async (req, res) => {
  res.json(await loadApplication(String(req.params.id), req.user!));
}));

/**
 * Potvrda uplate kotizacije. Datoteka stiže kao tijelo zahtjeva (Content-Type = vrsta datoteke),
 * pa nije potreban multipart parser; naziv ide u upitni dio adrese.
 */
applications.post('/:id/document', raw({ type: () => true, limit: MAX_DOC_BYTES }), wrap(async (req, res) => {
  const { filename } = z.object({ filename: z.string().min(1).max(120) }).parse(req.query);
  const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (!DOC_TYPES[type]) {
    throw new HttpError(415, 'Dopušteni su PDF i slike (JPEG, PNG, WEBP, HEIC).', 'BAD_DOC_TYPE');
  }
  const content = req.body as Buffer;
  if (!Buffer.isBuffer(content) || content.length === 0) throw new HttpError(400, 'Datoteka je prazna.');

  const a = await loadApplication(String(req.params.id), req.user!);
  if (a.status !== 'pending') throw new HttpError(409, 'Prijava je već riješena, prilog se više ne može mijenjati.');

  // Jedan prilog po prijavi: novi zamjenjuje stari.
  const safeName = filename.replace(/[/\\]/g, '_').slice(0, 120);
  await tx(async (c) => {
    await c.query('DELETE FROM application_documents WHERE application_id = $1', [a.id]);
    await c.query(
      'INSERT INTO application_documents(application_id, filename, mime_type, size_bytes, content) VALUES ($1,$2,$3,$4,$5)',
      [a.id, safeName, type, content.length, content]);
  });
  res.status(201).json({ filename: safeName, mimeType: type, sizeBytes: content.length });
}));

applications.get('/:id/document', wrap(async (req, res) => {
  const a = await loadApplication(String(req.params.id), req.user!);
  const { rows } = await pool.query(
    'SELECT filename, mime_type, content FROM application_documents WHERE application_id = $1', [a.id]);
  const d = rows[0];
  if (!d) throw new HttpError(404, 'Prijava nema priloženu potvrdu.');
  res.set('Content-Type', d.mime_type);
  res.set('Content-Disposition', `attachment; filename="${encodeURIComponent(d.filename)}"`);
  res.send(d.content);
}));

applications.delete('/:id/document', wrap(async (req, res) => {
  const a = await loadApplication(String(req.params.id), req.user!);
  if (a.status !== 'pending') throw new HttpError(409, 'Prijava je već riješena.');
  await pool.query('DELETE FROM application_documents WHERE application_id = $1', [a.id]);
  res.status(204).end();
}));

/** Povlačenje vlastite prijave dok je još neriješena. Ekipa i sastav ostaju. */
applications.delete('/:id', wrap(async (req, res) => {
  const a = await loadApplication(String(req.params.id), req.user!);
  if (a.status !== 'pending') throw new HttpError(409, 'Prijava je već riješena.');
  await pool.query(`UPDATE team_applications SET status = 'withdrawn', decided_at = now() WHERE id = $1`, [a.id]);
  res.status(204).end();
}));

// --- Odluka voditelja natjecanja ---

applications.post('/:id/approve', wrap(async (req, res) => {
  const b = z.object({
    note: z.string().max(300).nullish(),
    /** Evidentirana uplata kotizacije pri prihvaćanju (neobavezno). */
    feePaid: z.number().min(0).max(1_000_000).nullish(),
  }).parse(req.body);

  const decided = await tx(async (c) => {
    const a = await lockForDecision(c, String(req.params.id), req.user!);
    if ((await c.query('SELECT 1 FROM matches WHERE league_id = $1 LIMIT 1', [a.league_id])).rowCount) {
      throw new HttpError(409, 'Raspored je već generiran. Obrišite utakmice prije dodavanja ekipe.');
    }
    await c.query('INSERT INTO league_teams(league_id, team_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [a.league_id, a.team_id]);
    if (b.feePaid != null) {
      await c.query(
        `UPDATE league_teams SET fee_paid = $3::numeric, fee_paid_at = CASE WHEN $3::numeric > 0 THEN now() ELSE NULL END
          WHERE league_id = $1 AND team_id = $2`, [a.league_id, a.team_id, b.feePaid]);
    }
    await c.query(
      `UPDATE team_applications SET status = 'approved', decision_note = $2, decided_at = now(), decided_by = $3 WHERE id = $1`,
      [a.id, b.note ?? null, req.user!.id]);
    return a;
  });

  const { rows } = await pool.query(`${SELECT_APPLICATION} WHERE a.id = $1`, [decided.id]);
  res.json(rows[0]);
  notifyDecision(decided, true);
  if (decided.notify_email) {
    queueMail(applicationDecisionMail(decided.applicant_email, decided.applicant_name, decided.team_name, decided.league_name, true, b.note ?? null));
  }
}));

applications.post('/:id/reject', wrap(async (req, res) => {
  const b = z.object({ note: z.string().max(300).nullish() }).parse(req.body);

  const decided = await tx(async (c) => {
    const a = await lockForDecision(c, String(req.params.id), req.user!);
    await c.query(
      `UPDATE team_applications SET status = 'rejected', decision_note = $2, decided_at = now(), decided_by = $3 WHERE id = $1`,
      [a.id, b.note ?? null, req.user!.id]);
    return a;
  });

  const { rows } = await pool.query(`${SELECT_APPLICATION} WHERE a.id = $1`, [decided.id]);
  res.json(rows[0]);
  notifyDecision(decided, false);
  if (decided.notify_email) {
    queueMail(applicationDecisionMail(decided.applicant_email, decided.applicant_name, decided.team_name, decided.league_name, false, b.note ?? null));
  }
}));
