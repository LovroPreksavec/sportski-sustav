import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { migrate } from '../src/migrate.js';
import { pool } from '../src/db.js';
import { outbox } from '../src/lib/mail.js';
import { sendDueReminders } from '../src/lib/reminders.js';
import { addDemoTeams } from '../src/lib/demo-teams.js';
import { peekCaptchaAnswer } from '../src/lib/captcha.js';

const app = createApp();
const api = (m: 'get' | 'post' | 'put' | 'patch' | 'delete', url: string, token?: string) => {
  const r = request(app)[m](`/api${url}`);
  return token ? r.set('Authorization', `Bearer ${token}`) : r;
};

let org = '', cap1 = '', cap2 = '', ref = '', refId = '', cap1Id = '', viewer = '';
let venueId = '', qr = '';
const future = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

/** Token iz zadnjeg maila za potvrdu poslanog na adresu. */
const mailToken = (email: string) => {
  const m = [...outbox].reverse().find((x) => x.to === email);
  return m?.text.match(/potvrda-emaila\?token=([\w-]+)/)?.[1] ?? '';
};

/** Riješena captcha za obrazac registracije (test čita odgovor s poslužitelja). */
async function solvedCaptcha() {
  const c = await api('get', '/auth/captcha');
  expect(c.status).toBe(200);
  return { captchaId: c.body.id as string, captchaAnswer: peekCaptchaAnswer(c.body.id)! };
}
const registerReq = async (body: { email: string; name: string; password: string }) =>
  api('post', '/auth/register').send({ ...body, ...(await solvedCaptcha()) });

/** Registracija + potvrda emaila (poveznica iz maila) => prijavljeni korisnik. */
async function register(email: string, name: string) {
  const r = await registerReq({ email, name, password: 'lozinka123' });
  expect(r.status).toBe(201);
  expect(r.body.verificationRequired).toBe(true);
  expect(r.body.token).toBeUndefined();
  const v = await api('post', '/auth/verify-email').send({ token: mailToken(email) });
  expect(v.status).toBe(200);
  return v.body as { token: string; user: { id: string; role: string } };
}

beforeAll(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate();
  const o = await register('org@test.hr', 'Organizator');
  expect(o.user.role).toBe('organizer'); // prvi korisnik
  org = o.token;
  // Novi računi su obični korisnici ('viewer'); uloge dodjeljuje organizator.
  const r1 = await register('k1@test.hr', 'Kapetan Jedan');
  cap1 = r1.token; cap1Id = r1.user.id;
  expect(r1.user.role).toBe('viewer');
  expect((await api('patch', `/users/${cap1Id}/role`, org).send({ role: 'captain' })).status).toBe(200);
  const r2 = await register('k2@test.hr', 'Kapetan Dva');
  cap2 = r2.token;
  expect((await api('patch', `/users/${r2.user.id}/role`, org).send({ role: 'captain' })).status).toBe(200);
  const r = await register('sudac@test.hr', 'Sudac Marko');
  ref = r.token; refId = r.user.id;
  expect((await api('patch', `/users/${refId}/role`, org).send({ role: 'referee' })).status).toBe(200);
  ref = (await api('post', '/auth/login').send({ email: 'sudac@test.hr', password: 'lozinka123' })).body.token;
  viewer = (await register('gledatelj@test.hr', 'Petra Gledatelj')).token;
  const v = await api('post', '/venues', org).send({ name: 'Dvorana A', kind: 'dvorana' });
  venueId = v.body.id; qr = v.body.qr_token;
});
afterAll(() => pool.end());

describe('potvrda emaila', () => {
  it('bez potvrde nema prijave; poveznica iz maila potvrđuje i prijavljuje', async () => {
    const r = await registerReq({ email: 'Novi@Test.hr', name: 'Novi Korisnik', password: 'lozinka123' });
    expect(r.status).toBe(201);
    const login = await api('post', '/auth/login').send({ email: 'novi@test.hr', password: 'lozinka123' });
    expect(login.status).toBe(403);
    expect(login.body.code).toBe('EMAIL_NOT_VERIFIED');

    const first = mailToken('novi@test.hr');
    expect((await api('post', '/auth/resend-verification').send({ email: 'novi@test.hr' })).status).toBe(204);
    const second = mailToken('novi@test.hr');
    expect(second).not.toBe(first);
    // stari token više ne vrijedi
    expect((await api('post', '/auth/verify-email').send({ token: first })).status).toBe(400);

    const v = await api('post', '/auth/verify-email').send({ token: second });
    expect(v.status).toBe(200);
    expect(v.body.user.role).toBe('viewer');   // zadana uloga je obični korisnik
    // jednokratan
    expect((await api('post', '/auth/verify-email').send({ token: second })).status).toBe(400);
    expect((await api('post', '/auth/login').send({ email: 'novi@test.hr', password: 'lozinka123' })).status).toBe(200);
  });

  it('isti email ne može dvaput; resend za nepostojeći email ne otkriva ništa', async () => {
    const r = await registerReq({ email: 'org@test.hr', name: 'Netko', password: 'lozinka123' });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('EMAIL_TAKEN');
    expect((await api('post', '/auth/resend-verification').send({ email: 'nema@test.hr' })).status).toBe(204);
    expect((await api('post', '/auth/verify-email').send({ token: 'x'.repeat(43) })).status).toBe(400);
  });
});

describe('zaštita od lažnih računa', () => {
  const body = { email: 'bot@test.hr', name: 'Bot Botić', password: 'lozinka123' };

  it('bez captche nema registracije, a kriv odgovor troši captchu', async () => {
    const none = await api('post', '/auth/register').send(body);
    expect(none.status).toBe(400);
    expect(none.body.code).toBe('CAPTCHA_REQUIRED');

    const c = await api('get', '/auth/captcha');
    expect(c.headers['cache-control']).toContain('no-store');
    const answer = peekCaptchaAnswer(c.body.id)!;
    expect(answer).toMatch(/^[A-Z0-9]{5}$/);
    const wrong = answer[0] === 'A' ? `C${answer.slice(1)}` : `A${answer.slice(1)}`;
    const bad = await api('post', '/auth/register').send({ ...body, captchaId: c.body.id, captchaAnswer: wrong });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('CAPTCHA_INVALID');
    // Ista captcha se ne može pokušati ponovno, ni s točnim odgovorom.
    const replay = await api('post', '/auth/register').send({ ...body, captchaId: c.body.id, captchaAnswer: answer });
    expect(replay.body.code).toBe('CAPTCHA_INVALID');
    expect((await pool.query('SELECT 1 FROM users WHERE email = $1', [body.email])).rowCount).toBe(0);
  });

  it('captcha je slika bez teksta; odgovor ne ovisi o velikim slovima i razmacima', async () => {
    const c = await api('get', '/auth/captcha');
    const svg = c.body.svg as string;
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).not.toMatch(/<text|<script|href=/i);
    const answer = peekCaptchaAnswer(c.body.id)!;
    for (const ch of answer) expect(svg).not.toContain(`>${ch}<`);

    const sloppy = ` ${answer.slice(0, 2).toLowerCase()} ${answer.slice(2)} `;
    const ok = await api('post', '/auth/register').send({ ...body, captchaId: c.body.id, captchaAnswer: sloppy });
    expect(ok.status).toBe(201);
  });

  it('adrese za jednokratnu upotrebu nisu dopuštene', async () => {
    for (const email of ['netko@mailinator.com', 'netko@abc.yopmail.com']) {
      const r = await registerReq({ email, name: 'Lažni Račun', password: 'lozinka123' });
      expect(r.status).toBe(400);
      expect(r.body.code).toBe('DISPOSABLE_EMAIL');
    }
  });
});

describe('role-based pristup', () => {
  it('bez tokena je 401', async () => { expect((await api('get', '/venues')).status).toBe(401); });
  it('kapetan ne može kreirati teren, ali smije svoj turnir', async () => {
    expect((await api('post', '/venues', cap1).send({ name: 'X Teren' })).status).toBe(403);
    const l = await api('post', '/leagues', cap1).send({ name: 'Kapetanov turnir' });
    expect(l.status).toBe(201);
    expect(l.body.can_manage).toBe(true);
    // …ali globalne ekipe i dalje vodi organizator sustava
    expect((await api('post', '/teams', cap1).send({ name: 'Tuđa ekipa' })).status).toBe(403);
  });
  it('kapetan ne vidi QR tokene terena', async () => {
    const r = await api('get', '/venues', cap1);
    expect(r.body[0].qr_token).toBeUndefined();
  });
  it('sudac ne može rezervirati teren', async () => {
    const r = await api('post', '/bookings', ref).send({ venueId, startsAt: future(48), endsAt: future(49) });
    expect(r.status).toBe(403);
  });
  it('obični korisnik ne rezervira, ali vidi lige, raspored i tablicu', async () => {
    const r = await api('post', '/bookings', viewer).send({ venueId, startsAt: future(72), endsAt: future(73) });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('NOT_A_CAPTAIN');
    expect((await api('get', '/leagues', viewer)).status).toBe(200);
    expect((await api('get', '/matches', viewer)).status).toBe(200);
    expect((await api('get', '/teams', viewer)).status).toBe(200);
    const lg = await api('post', '/leagues', org).send({ name: 'Liga za gledatelje' });
    expect((await api('get', `/leagues/${lg.body.id}/standings`, viewer)).status).toBe(200);
    expect((await api('get', `/leagues/${lg.body.id}/matches`, viewer)).status).toBe(200);
    // ali ne i stvari rezervirane za organizatora
    expect((await api('get', `/leagues/${lg.body.id}/fees`, viewer)).status).toBe(403);
    expect((await api('get', '/users', viewer)).status).toBe(403);
  });
});

describe('rezervacije – zaštita od duplog bookinga', () => {
  it('preklapajući termin vraća 409', async () => {
    const a = await api('post', '/bookings', cap1).send({ venueId, startsAt: future(10), endsAt: future(12) });
    expect(a.status).toBe(201);
    const b = await api('post', '/bookings', cap2).send({ venueId, startsAt: future(11), endsAt: future(13) });
    expect(b.status).toBe(409);
    // susjedni termini (kraj = početak) nisu konflikt
    const c = await api('post', '/bookings', cap2).send({ venueId, startsAt: future(12), endsAt: future(13) });
    expect(c.status).toBe(201);
  });

  it('20 istovremenih zahtjeva za isti termin -> točno jedan uspije', async () => {
    const start = future(100), end = future(101);
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) =>
      api('post', '/bookings', i % 2 ? cap1 : cap2).send({ venueId, startsAt: start, endsAt: end })));
    const codes = results.map((r) => r.status);
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.filter((c) => c === 409)).toHaveLength(19);
    const n = await pool.query(`SELECT count(*)::int AS n FROM bookings WHERE venue_id=$1 AND lower(during)=$2 AND status='confirmed'`, [venueId, start]);
    expect(n.rows[0].n).toBe(1);
  });

  it('otkazani termin se može ponovno rezervirati; tuđu rezervaciju kapetan ne može otkazati', async () => {
    const a = await api('post', '/bookings', cap1).send({ venueId, startsAt: future(200), endsAt: future(201) });
    expect((await api('delete', `/bookings/${a.body.id}`, cap2)).status).toBe(403);
    expect((await api('delete', `/bookings/${a.body.id}`, cap1)).status).toBe(204);
    expect((await api('post', '/bookings', cap2).send({ venueId, startsAt: future(200), endsAt: future(201) })).status).toBe(201);
  });

  it('termin u prošlosti i predugi termin se odbijaju', async () => {
    expect((await api('post', '/bookings', cap1).send({ venueId, startsAt: future(-5), endsAt: future(-4) })).status).toBe(400);
    expect((await api('post', '/bookings', cap1).send({ venueId, startsAt: future(300), endsAt: future(320) })).status).toBe(400);
  });

  it('obavijest o oslobođenom terminu briše praćenje samo kad je termin stvarno slobodan', async () => {
    const a = await api('post', '/bookings', cap1).send({ venueId, startsAt: future(400), endsAt: future(401) });
    const w = await api('post', '/watches', cap2).send({ venueId, startsAt: future(400), endsAt: future(401) });
    expect(w.status).toBe(201);
    await api('delete', `/bookings/${a.body.id}`, cap1);
    await new Promise((r) => setTimeout(r, 300));
    expect((await api('get', '/watches', cap2)).body).toHaveLength(0); // obavijest "poslana", praćenje završeno
  });
});

describe('QR check-in', () => {
  it('prijava uspije samo uz vlastitu aktivnu rezervaciju', async () => {
    const soon = await pool.query(
      `INSERT INTO bookings(venue_id, user_id, title, during)
       SELECT $1, id, 'Trening', tstzrange(now() - interval '10 minutes', now() + interval '50 minutes') FROM users WHERE email='k1@test.hr' RETURNING id`, [venueId]);
    const ok = await api('post', '/checkin', cap1).send({ qrToken: qr });
    expect(ok.status).toBe(200);
    expect(ok.body.bookingId).toBe(soon.rows[0].id);
    expect((await api('post', '/checkin', cap1).send({ qrToken: qr })).body.alreadyCheckedIn).toBe(true);
    expect((await api('post', '/checkin', cap2).send({ qrToken: qr })).status).toBe(404);
    expect((await api('post', '/checkin', cap1).send({ qrToken: 'nepostojeci-token-123' })).status).toBe(404);
    await pool.query('DELETE FROM bookings WHERE id=$1', [soon.rows[0].id]);
  });
});

describe('liga: parovi, raspored, konflikti, rezultati, tablica', () => {
  let leagueId = '', matches: any[] = [];
  const teamIds: string[] = [];

  it('kreira ekipe i ligu te generira parove', async () => {
    for (const n of ['Lavovi', 'Orlovi', 'Vukovi', 'Medvjedi']) {
      teamIds.push((await api('post', '/teams', org).send({ name: n })).body.id);
    }
    const l = await api('post', '/leagues', org).send({ name: 'Školska liga', pointsWin: 3, pointsDraw: 1, pointsLoss: 0 });
    expect(l.status).toBe(201); leagueId = l.body.id;
    expect((await api('put', `/leagues/${leagueId}/teams`, org).send({ teamIds })).status).toBe(204);
    const g = await api('post', `/leagues/${leagueId}/generate`, org);
    expect(g.body.matches).toBe(6);
    expect((await api('post', `/leagues/${leagueId}/generate`, org)).status).toBe(409);
    matches = (await api('get', `/leagues/${leagueId}/matches`, org)).body;
    expect(matches).toHaveLength(6);
  });

  it('automatski raspored popuni sve utakmice bez konflikata', async () => {
    const r = await api('post', `/leagues/${leagueId}/autoschedule`, org).send({
      venueIds: [venueId], startDate: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
      weekdays: [0, 1, 2, 3, 4, 5, 6], dailyStart: '10:00', dailyEnd: '14:00', slotMinutes: 60, gapMinutes: 0,
    });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ scheduled: 6, unscheduled: 0 });
    matches = (await api('get', `/leagues/${leagueId}/matches`, org)).body;
    const slots = matches.map((m) => m.starts_at);
    expect(new Set(slots).size).toBe(6); // jedan teren -> svi termini različiti
  });

  it('ručno premještanje na zauzet teren/ekipu vraća 409, a check-slot objašnjava zašto', async () => {
    const [m1, m2] = matches;
    const body = { venueId, startsAt: m1.starts_at, endsAt: m1.ends_at };
    const check = await api('post', `/matches/${m2.id}/check-slot`, org).send(body);
    expect(check.body.some((c: any) => c.kind === 'venue')).toBe(true);
    expect((await api('put', `/matches/${m2.id}/schedule`, org).send(body)).status).toBe(409);
    // neuspjeli pokušaj ne smije izgubiti stari termin utakmice (transakcija je vraćena)
    const after = (await api('get', `/leagues/${leagueId}/matches`, org)).body.find((m: any) => m.id === m2.id);
    expect(after.starts_at).toBe(m2.starts_at);
  });

  it('sudac ne može suditi dvije utakmice istovremeno', async () => {
    const [m0, m1] = matches; // 1. kolo: dvije utakmice s različitim ekipama
    const v2 = await api('post', '/venues', org).send({ name: 'Teren B' });
    // Dodijeli suca prvoj utakmici (isti termin i teren).
    const first = await api('put', `/matches/${m0.id}/schedule`, org).send({
      venueId, startsAt: m0.starts_at, endsAt: m0.ends_at, refereeId: refId });
    expect(first.status).toBe(200);
    // Druga utakmica u isto vrijeme na drugom terenu s istim sucem -> konflikt suca.
    const body = { venueId: v2.body.id, startsAt: m0.starts_at, endsAt: m0.ends_at, refereeId: refId };
    const check = await api('post', `/matches/${m1.id}/check-slot`, org).send(body);
    expect(check.body.map((c: any) => c.kind)).toEqual(['referee']);
    const clash = await api('put', `/matches/${m1.id}/schedule`, org).send(body);
    expect(clash.status).toBe(409);
    expect(clash.body.error).toMatch(/Sudac/);
    // Bez suca isti termin na drugom terenu je u redu (druge ekipe, drugi teren).
    expect((await api('put', `/matches/${m1.id}/schedule`, org).send({ ...body, refereeId: null })).status).toBe(200);
  });

  it('rezultat: samo dodijeljeni sudac; offline sinkronizacija je idempotentna i LWW', async () => {
    const m = (await api('get', `/leagues/${leagueId}/matches`, org)).body.find((x: any) => x.referee_id === refId);
    expect(m).toBeTruthy();
    const t0 = new Date(Date.now() - 60_000).toISOString();
    const t1 = new Date().toISOString();
    const op = (id: string, h: number, a: number, at: string, status = 'finished') =>
      ({ opId: id, matchId: m.id, homeScore: h, awayScore: a, status, recordedAt: at });

    expect((await api('post', `/matches/${m.id}/result`, cap1).send(op('op-cap-0001', 1, 0, t1))).status).toBe(403);

    const live = await api('post', `/matches/${m.id}/result`, ref).send(op('op-live-0001', 1, 0, t0, 'live'));
    expect(live.body.outcome).toBe('applied');

    const sync = await api('post', '/sync/results', ref).send({ ops: [
      op('op-live-0001', 1, 0, t0, 'live'),      // duplikat -> ignoriran
      op('op-old-00001', 9, 9, new Date(Date.now() - 3600_000).toISOString(), 'live'), // stariji od zapisanog -> stale
      op('op-fin-00001', 3, 2, t1),
    ] });
    expect(sync.body.results.map((r: any) => r.outcome)).toEqual(['duplicate', 'stale', 'applied']);

    const st = (await api('get', `/leagues/${leagueId}/standings`, org)).body;
    const winner = st.find((s: any) => s.points === 3);
    expect(winner).toBeTruthy();
    expect(st.reduce((n: number, s: any) => n + s.played, 0)).toBe(2);
  });
});

describe('oprema i oštećenja', () => {
  it('svaka uloga prijavljuje, samo organizator zatvara', async () => {
    const e = await api('post', '/equipment', org).send({ name: 'Lopte (set)', category: 'lopte', quantity: 10 });
    expect(e.status).toBe(201);
    const rep = await api('post', `/equipment/${e.body.id}/damage`, ref).send({ description: 'Puknuo šav na dvije lopte', severity: 'major' });
    expect(rep.status).toBe(201);
    expect((await api('get', '/equipment', cap1)).body[0].status).toBe('damaged');
    expect((await api('patch', `/damage-reports/${rep.body.id}/resolve`, ref).send({})).status).toBe(403);
    expect((await api('patch', `/damage-reports/${rep.body.id}/resolve`, org).send({})).status).toBe(200);
    expect((await api('get', '/equipment', cap1)).body[0].status).toBe('ok');
  });
});

describe('brisanje računa', () => {
  const deleteToken = (email: string) => {
    const m = [...outbox].reverse().find((x) => x.to === email && x.subject.includes('brisanje'));
    return m?.text.match(/brisanje-racuna\?token=([\w-]+)/)?.[1] ?? '';
  };

  it('lozinka -> mail s poveznicom -> potvrda: anonimizacija, otkazane rezervacije, sesija prestaje vrijediti', async () => {
    const u = await register('brisi@test.hr', 'Za Brisanje');
    expect((await api('patch', `/users/${u.user.id}/role`, org).send({ role: 'captain' })).status).toBe(200);
    const b = await api('post', '/bookings', u.token).send({ venueId, startsAt: future(300), endsAt: future(301) });
    expect(b.status).toBe(201);

    expect((await api('post', '/auth/delete-account', u.token).send({ password: 'kriva-lozinka' })).status).toBe(403);
    const r = await api('post', '/auth/delete-account', u.token).send({ password: 'lozinka123' });
    expect(r.status).toBe(202);
    const token = deleteToken('brisi@test.hr');
    expect(token).not.toBe('');
    // samo zahtjev još ništa ne briše
    expect((await api('get', '/auth/me', u.token)).status).toBe(200);

    expect((await api('post', '/auth/delete-account/confirm').send({ token })).status).toBe(200);
    expect(outbox.at(-1)?.subject).toContain('obrisan');
    expect((await api('get', '/auth/me', u.token)).status).toBe(401);
    expect((await api('post', '/auth/login').send({ email: 'brisi@test.hr', password: 'lozinka123' })).status).toBe(401);
    expect((await api('post', '/auth/delete-account/confirm').send({ token })).status).toBe(400);   // jednokratno

    const row = (await pool.query(`SELECT email, name, deleted_at FROM users WHERE id = $1`, [u.user.id])).rows[0];
    expect(row.name).toBe('Obrisani korisnik');
    expect(row.email).not.toContain('brisi@test.hr');
    expect(row.deleted_at).not.toBeNull();
    const bk = (await pool.query(`SELECT status FROM bookings WHERE id = $1`, [b.body.id])).rows[0];
    expect(bk.status).toBe('cancelled');
    // isti email se može ponovno registrirati
    expect((await registerReq({ email: 'brisi@test.hr', name: 'Opet Ja', password: 'lozinka123' })).status).toBe(201);
  });

  it('jedini organizator ne može obrisati račun', async () => {
    const r = await api('post', '/auth/delete-account', org).send({ password: 'lozinka123' });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('LAST_ORGANIZER');
  });
});

describe('kotizacija (opcionalna)', () => {
  it('bez kotizacije liga radi kao i dosad; s kotizacijom se evidentiraju uplate', async () => {
    // 1) Školsko natjecanje – kotizacija isključena (default)
    const skolska = await api('post', '/leagues', org).send({ name: 'Školska liga bez kotizacije' });
    expect(skolska.status).toBe(201);
    expect(skolska.body.fee_enabled).toBe(false);
    const f0 = await api('get', `/leagues/${skolska.body.id}/fees`, org);
    expect(f0.status).toBe(200);
    expect(f0.body.feeEnabled).toBe(false);
    expect(f0.body.summary.expected).toBe(0);

    // 2) Ulični turnir – kotizacija uključena već pri stvaranju
    const turnir = await api('post', '/leagues', org).send({
      name: 'Ulični turnir', feeEnabled: true, feeAmount: 50, feeCurrency: 'EUR', feeNote: 'nagrade i proslava',
    });
    expect(turnir.status).toBe(201);
    const lid = turnir.body.id;
    expect(turnir.body.fee_enabled).toBe(true);

    const t1 = (await api('post', '/teams', org).send({ name: 'Kotizacija Ekipa A' })).body.id;
    const t2 = (await api('post', '/teams', org).send({ name: 'Kotizacija Ekipa B' })).body.id;
    expect((await api('put', `/leagues/${lid}/teams`, org).send({ teamIds: [t1, t2] })).status).toBe(204);

    let fees = (await api('get', `/leagues/${lid}/fees`, org)).body;
    expect(fees.summary).toMatchObject({ expected: 100, collected: 0, outstanding: 100, teamCount: 2 });
    expect(fees.teams.every((t: { status: string }) => t.status === 'unpaid')).toBe(true);

    // Uplata jedne ekipe u cijelosti, druge djelomično
    expect((await api('put', `/leagues/${lid}/fees/${t1}`, org).send({ paid: 50, note: 'gotovina' })).status).toBe(200);
    expect((await api('put', `/leagues/${lid}/fees/${t2}`, org).send({ paid: 20 })).status).toBe(200);
    fees = (await api('get', `/leagues/${lid}/fees`, org)).body;
    expect(fees.summary).toMatchObject({ expected: 100, collected: 70, outstanding: 30 });
    expect(fees.teams.find((t: { teamId: string }) => t.teamId === t1).status).toBe('paid');
    expect(fees.teams.find((t: { teamId: string }) => t.teamId === t2).status).toBe('partial');

    // Promjena popisa ekipa ne briše evidentiranu uplatu ekipe koja ostaje
    const t3 = (await api('post', '/teams', org).send({ name: 'Kotizacija Ekipa C' })).body.id;
    expect((await api('put', `/leagues/${lid}/teams`, org).send({ teamIds: [t1, t2, t3] })).status).toBe(204);
    fees = (await api('get', `/leagues/${lid}/fees`, org)).body;
    expect(fees.teams.find((t: { teamId: string }) => t.teamId === t1).paid).toBe(50);
    expect(fees.summary.expected).toBe(150);

    // Isključivanje kotizacije čuva podatke, ali liga više ne traži naplatu
    expect((await api('put', `/leagues/${lid}/fee`, org).send({ feeEnabled: false })).status).toBe(200);
    fees = (await api('get', `/leagues/${lid}/fees`, org)).body;
    expect(fees.feeEnabled).toBe(false);
    expect(fees.summary.expected).toBe(0);
    expect(fees.teams.find((t: { teamId: string }) => t.teamId === t1).paid).toBe(50);
  });

  it('kotizaciju vodi samo organizator', async () => {
    const l = (await api('post', '/leagues', org).send({ name: 'Liga ovlasti', feeEnabled: true, feeAmount: 10 })).body;
    expect((await api('get', `/leagues/${l.id}/fees`, cap1)).status).toBe(403);
    expect((await api('put', `/leagues/${l.id}/fee`, cap1).send({ feeEnabled: false })).status).toBe(403);
  });
});

/** Mailovi za jednog primatelja, vezani uz konkretan predmet i sadržaj (npr. naziv ekipe). */
const mailsTo = (email: string, subjectPart: string, marker: string) =>
  outbox.filter((m) => m.to === email && m.subject.includes(subjectPart) && (m.subject + m.text).includes(marker));

describe('obavijesti izvan aplikacije (email)', () => {
  it('podsjetnik prije utakmice ide kapetanima i sucu, i to samo jednom', async () => {
    // Liga s jednom utakmicom: kapetan ekipe je k1@test.hr
    const t1 = (await api('post', '/teams', org).send({ name: 'Podsjetnik A', captainId: cap1Id })).body.id;
    const t2 = (await api('post', '/teams', org).send({ name: 'Podsjetnik B' })).body.id;
    const lg = (await api('post', '/leagues', org).send({ name: 'Liga podsjetnika' })).body.id;
    await api('put', `/leagues/${lg}/teams`, org).send({ teamIds: [t1, t2] });
    expect((await api('post', `/leagues/${lg}/generate`, org)).status).toBe(201);
    const match = (await api('get', `/leagues/${lg}/matches`, org)).body[0];

    const v = (await api('post', '/venues', org).send({ name: 'Dvorana Podsjetnik', kind: 'dvorana' })).body;
    // termin za 3 h -> ulazi u prozor podsjetnika (24 h)
    expect((await api('put', `/matches/${match.id}/schedule`, org)
      .send({ venueId: v.id, startsAt: future(3), endsAt: future(4), refereeId: refId })).status).toBe(200);

    const before = outbox.length;
    const sent = await sendDueReminders(24);
    expect(sent).toBeGreaterThan(0);
    expect(mailsTo('k1@test.hr', 'Podsjetnik:', 'Podsjetnik A').length).toBe(1);
    expect(mailsTo('sudac@test.hr', 'Podsjetnik:', 'Podsjetnik A').length).toBe(1);
    expect(outbox.length).toBeGreaterThan(before);

    // ponovni prolaz ne šalje isti podsjetnik dvaput
    expect(await sendDueReminders(24)).toBe(0);
    expect(mailsTo('k1@test.hr', 'Podsjetnik:', 'Podsjetnik A').length).toBe(1);
  });

  it('promjena termina/dvorane javlja se mailom, a isključenje obavijesti se poštuje', async () => {
    const t1 = (await api('post', '/teams', org).send({ name: 'Promjena A', captainId: cap1Id })).body.id;
    const t2 = (await api('post', '/teams', org).send({ name: 'Promjena B' })).body.id;
    const lg = (await api('post', '/leagues', org).send({ name: 'Liga promjena' })).body.id;
    await api('put', `/leagues/${lg}/teams`, org).send({ teamIds: [t1, t2] });
    await api('post', `/leagues/${lg}/generate`, org);
    const match = (await api('get', `/leagues/${lg}/matches`, org)).body[0];
    const v1 = (await api('post', '/venues', org).send({ name: 'Dvorana Prva', kind: 'dvorana' })).body;
    const v2 = (await api('post', '/venues', org).send({ name: 'Dvorana Druga', kind: 'dvorana' })).body;

    // prvi put: "Termin je određen"
    await api('put', `/matches/${match.id}/schedule`, org).send({ venueId: v1.id, startsAt: future(100), endsAt: future(101) });
    await new Promise((r) => setTimeout(r, 120));
    expect(mailsTo('k1@test.hr', 'Termin je određen', 'Promjena A').length).toBe(1);

    // premještanje u drugu dvoranu -> "Promjena"
    await api('put', `/matches/${match.id}/schedule`, org).send({ venueId: v2.id, startsAt: future(102), endsAt: future(103) });
    await new Promise((r) => setTimeout(r, 120));
    const changed = mailsTo('k1@test.hr', 'Promjena (', 'Promjena A');
    expect(changed.length).toBe(1);
    expect(changed[0].text).toContain('Dvorana Druga');
    expect(changed[0].text).toContain('Prije:');

    // korisnik isključi email obavijesti -> više ne dobiva
    expect((await api('patch', '/auth/me/preferences', cap1).send({ notifyEmail: false })).status).toBe(200);
    await api('put', `/matches/${match.id}/schedule`, org).send({ venueId: v1.id, startsAt: future(104), endsAt: future(105) });
    await new Promise((r) => setTimeout(r, 120));
    expect(mailsTo('k1@test.hr', 'Promjena (', 'Promjena A').length).toBe(1);   // i dalje samo prva
    expect((await api('patch', '/auth/me/preferences', cap1).send({ notifyEmail: true })).status).toBe(200);
  });
});

describe('prijava ekipe na turnir', () => {
  const PDF = Buffer.from('%PDF-1.4 potvrda o uplati kotizacije');
  let leagueId = '', appId = '', teamId = '', applicant = '', applicantId = '';

  it('obični korisnik prijavi ekipu, postane joj kapetan i priloži potvrdu uplate', async () => {
    const l = await api('post', '/leagues', org).send({
      name: 'Ulični turnir 5+1', sport: 'mali nogomet', outfieldPlayers: 5, hasGoalkeeper: true,
      feeEnabled: true, feeAmount: 40, feeNote: 'nagrade i suci',
    });
    expect(l.status).toBe(201);
    leagueId = l.body.id;
    expect(l.body.outfield_players).toBe(5);

    const u = await register('prijavitelj@test.hr', 'Luka Prijavitelj');
    applicant = u.token; applicantId = u.user.id;
    expect(u.user.role).toBe('viewer');

    const r = await api('post', '/applications', applicant).send({
      leagueId, teamName: 'Ulični Lavovi', contactPhone: '0911234567', note: 'Plaćeno 40 EUR, potvrda u prilogu.',
      roster: [
        { name: 'Vratar Vinko', position: 'GK', shirtNumber: 1 },
        { name: 'Branič Bruno', position: 'DEF', shirtNumber: 4 },
        { name: 'Branič Borna', position: 'DEF', shirtNumber: 5 },
        { name: 'Vezni Vedran', position: 'MID', shirtNumber: 8 },
        { name: 'Napad Nikola', position: 'FWD', shirtNumber: 9 },
        { name: 'Napad Noa', position: 'FWD', shirtNumber: 11 },
        { name: 'Klupa Karlo', position: 'MID', shirtNumber: 14, starter: false },
      ],
    });
    expect(r.status).toBe(201);
    appId = r.body.id; teamId = r.body.team_id;
    expect(r.body.status).toBe('pending');
    expect(r.body.team_name).toBe('Ulični Lavovi');
    expect(r.body.player_count).toBe(7);

    // prijavitelj je od sada kapetan te ekipe
    expect((await api('get', '/auth/me', applicant)).body.role).toBe('captain');
    const team = await api('get', `/teams/${teamId}`, applicant);
    expect(team.body.captain_id).toBe(applicantId);
    expect(team.body.canManage).toBe(true);

    // potvrda uplate: prilog ide kao tijelo zahtjeva
    const up = await api('post', `/applications/${appId}/document?filename=uplatnica.pdf`, applicant)
      .set('Content-Type', 'application/pdf').send(PDF);
    expect(up.status).toBe(201);
    expect(up.body.sizeBytes).toBe(PDF.length);

    const down = await api('get', `/applications/${appId}/document`, org).buffer();
    expect(down.status).toBe(200);
    expect(down.headers['content-type']).toContain('application/pdf');
    expect(Buffer.from(down.body).equals(PDF)).toBe(true);
  });

  it('odbija nedopuštenu vrstu datoteke i tuđi pristup prijavi', async () => {
    const bad = await api('post', `/applications/${appId}/document?filename=virus.exe`, applicant)
      .set('Content-Type', 'application/x-msdownload').send(Buffer.from('MZ'));
    expect(bad.status).toBe(415);
    expect((await api('get', `/applications/${appId}`, cap2)).status).toBe(403);
    expect((await api('get', `/applications/${appId}/document`, cap2)).status).toBe(403);
    expect((await api('get', `/applications/${appId}`, applicant)).status).toBe(200);
  });

  it('ista ekipa se ne može prijaviti dvaput', async () => {
    const again = await api('post', '/applications', applicant).send({ leagueId, teamId });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('ALREADY_APPLIED');
  });

  it('organizator prihvaća prijavu: ekipa ulazi u ligu i evidentira se kotizacija', async () => {
    const pending = await api('get', `/applications?leagueId=${leagueId}&status=pending`, org);
    expect(pending.body).toHaveLength(1);
    expect(pending.body[0].document_name).toBe('uplatnica.pdf');

    const ok = await api('post', `/applications/${appId}/approve`, org).send({ feePaid: 40, note: 'Uplata vidljiva na izvodu.' });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('approved');

    const fees = await api('get', `/leagues/${leagueId}/fees`, org);
    expect(fees.body.teams).toHaveLength(1);
    expect(fees.body.teams[0].status).toBe('paid');
    expect(mailsTo('prijavitelj@test.hr', 'Prijava prihvaćena', 'Ulični Lavovi').length).toBe(1);

    // dvaput se ne rješava
    expect((await api('post', `/applications/${appId}/approve`, org).send({})).status).toBe(409);
  });

  it('kapetan slaže formaciju, a tuđi sastav ne dira', async () => {
    const team = await api('get', `/teams/${teamId}`, applicant);
    expect(team.body.formation.format).toBe('5+1');
    expect(team.body.formation.label).toBe('2-1-2');
    expect(team.body.formation.valid).toBe(true);

    // premještanje veznog u napad: 2-0-3
    const mid = team.body.players.find((p: { name: string }) => p.name === 'Vezni Vedran');
    const moved = await api('put', `/teams/${teamId}/lineup`, applicant).send({ players: [{ id: mid.id, position: 'FWD' }] });
    expect(moved.status).toBe(200);
    expect(moved.body.formation.label).toBe('2-0-3');

    // klupa u prvu postavu -> igrač viška
    const bench = team.body.players.find((p: { name: string }) => p.name === 'Klupa Karlo');
    const over = await api('put', `/teams/${teamId}/lineup`, applicant).send({ players: [{ id: bench.id, starter: true }] });
    expect(over.body.formation.valid).toBe(false);
    expect(over.body.formation.problems.join(' ')).toContain('viška');

    // natrag na 2-1-2
    await api('put', `/teams/${teamId}/lineup`, applicant)
      .send({ players: [{ id: mid.id, position: 'MID' }, { id: bench.id, starter: false }] });

    expect((await api('put', `/teams/${teamId}/lineup`, cap2).send({ players: [] })).status).toBe(403);
    expect((await api('post', `/teams/${teamId}/players`, cap2).send({ name: 'Uljez Ivo' })).status).toBe(403);
    // organizator smije
    const added = await api('post', `/teams/${teamId}/players`, org).send({ name: 'Rezerva Roko', position: 'DEF', shirtNumber: 2, starter: false });
    expect(added.status).toBe(201);
    // broj na dresu je jedinstven u ekipi
    expect((await api('post', `/teams/${teamId}/players`, org).send({ name: 'Dvojnik Dino', shirtNumber: 2 })).body.code).toBe('SHIRT_TAKEN');
  });

  it('kapetan slaže raspored unutar linije – npr. veznog stavi u sredinu napada', async () => {
    const team = (await api('get', `/teams/${teamId}`, applicant)).body;
    const id = (name: string) => team.players.find((p: { name: string }) => p.name === name).id as string;
    const line = (players: { position: string; starter: boolean; name: string }[], pos: string) =>
      players.filter((p) => p.starter && p.position === pos).map((p) => p.name);
    expect(line(team.players, 'FWD')).toEqual(['Napad Nikola', 'Napad Noa']);   // bez složenog redoslijeda: po broju

    // Noa lijevo, Nikola desno.
    let r = await api('put', `/teams/${teamId}/lineup`, applicant)
      .send({ players: [{ id: id('Napad Noa'), order: 0 }, { id: id('Napad Nikola'), order: 1 }] });
    expect(line(r.body.players, 'FWD')).toEqual(['Napad Noa', 'Napad Nikola']);

    // Vezni Vedran povučen u napad, točno između njih.
    r = await api('put', `/teams/${teamId}/lineup`, applicant).send({ players: [
      { id: id('Napad Noa'), order: 0 }, { id: id('Vezni Vedran'), position: 'FWD', starter: true, order: 1 }, { id: id('Napad Nikola'), order: 2 },
    ] });
    expect(line(r.body.players, 'FWD')).toEqual(['Napad Noa', 'Vezni Vedran', 'Napad Nikola']);
    expect(r.body.formation.label).toBe('2-0-3');
    expect(r.body.players.find((p: { name: string }) => p.name === 'Vezni Vedran').order).toBe(1);

    // Promjena linije bez zadanog mjesta: igrač ide na kraj nove linije (mjesto se briše).
    r = await api('put', `/teams/${teamId}/lineup`, applicant).send({ players: [{ id: id('Vezni Vedran'), position: 'MID' }] });
    expect(r.body.players.find((p: { name: string }) => p.name === 'Vezni Vedran').order).toBeNull();
    expect(r.body.formation.label).toBe('2-1-2');
    expect((await api('put', `/teams/${teamId}/lineup`, applicant).send({ players: [{ id: id('Napad Noa'), order: 100 }] })).status).toBe(400);
  });

  it('prijava se odbija s obrazloženjem, a vlastita se može povući', async () => {
    const u = await register('odbijeni@test.hr', 'Ivo Odbijeni');
    const r = await api('post', '/applications', u.token).send({ leagueId, teamName: 'Nepozvani' });
    expect(r.status).toBe(201);
    const no = await api('post', `/applications/${r.body.id}/reject`, org).send({ note: 'Kotizacija nije uplaćena.' });
    expect(no.status).toBe(200);
    expect(no.body.status).toBe('rejected');
    expect(mailsTo('odbijeni@test.hr', 'Prijava nije prihvaćena', 'Nepozvani').length).toBe(1);

    const w = await register('povucen@test.hr', 'Ana Povučena');
    const r2 = await api('post', '/applications', w.token).send({ leagueId, teamName: 'Predomislili se' });
    expect((await api('delete', `/applications/${r2.body.id}`, w.token)).status).toBe(204);
    expect((await api('get', `/applications/${r2.body.id}`, w.token)).body.status).toBe('withdrawn');
  });

  it('nakon generiranog rasporeda prijave su zatvorene', async () => {
    const other = await api('post', '/leagues', org).send({ name: 'Zatvorena liga' });
    const t1 = (await api('post', '/teams', org).send({ name: 'Zatvorena A' })).body.id;
    const t2 = (await api('post', '/teams', org).send({ name: 'Zatvorena B' })).body.id;
    await api('put', `/leagues/${other.body.id}/teams`, org).send({ teamIds: [t1, t2] });
    await api('post', `/leagues/${other.body.id}/generate`, org);
    const late = await api('post', '/applications', applicant).send({ leagueId: other.body.id, teamName: 'Zakasnjeli' });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('APPLICATIONS_CLOSED');
  });

  it('format ekipe se može promijeniti i formacija se preračuna', async () => {
    const r = await api('put', `/leagues/${leagueId}/format`, org).send({ outfieldPlayers: 10, hasGoalkeeper: true });
    expect(r.status).toBe(200);
    const team = await api('get', `/teams/${teamId}`, applicant);
    expect(team.body.formation.format).toBe('10+1');
    expect(team.body.formation.valid).toBe(false);          // 5 u polju, a treba 10
    expect((await api('put', `/leagues/${leagueId}/format`, applicant).send({ outfieldPlayers: 5 })).status).toBe(403);
  });
});

describe('tijek utakmice i statistika kroz godine', () => {
  interface EventsPayload {
    match: { id: string; home_team_id: string; away_team_id: string; status: string; home_score: number | null; away_score: number | null };
    trackAssists: boolean; canEdit: boolean;
    events: { id: string; type: string; teamId: string; minute: number | null; playerName: string | null; assistName: string | null }[];
    teams: { home: { id: string; players: { id: string; name: string }[] }; away: { id: string; players: { id: string; name: string }[] } };
    stats: { playerId: string; playerName: string; goals: number; assists: number; ownGoals: number; side: string }[];
    score: { fromEvents: { home: number; away: number }; recorded: { home: number; away: number } | null; matches: boolean };
  }

  let series = '', l25 = '', l26 = '', match25 = '', match26 = '';
  let teamA = '', teamB = '', ivan = '', luka = '', petar = '';

  /** Izdanje turnira s dvije ekipe i generiranim rasporedom. */
  async function edition(name: string, season: number, teamIds: string[]) {
    const l = await api('post', '/leagues', org).send({
      name, seriesName: 'Zimski turnir', season, outfieldPlayers: 5, hasGoalkeeper: true,
    });
    expect(l.status).toBe(201);
    await api('put', `/leagues/${l.body.id}/teams`, org).send({ teamIds });
    expect((await api('post', `/leagues/${l.body.id}/generate`, org)).status).toBe(201);
    const m = (await api('get', `/leagues/${l.body.id}/matches`, org)).body[0];
    return { league: l.body, matchId: m.id as string };
  }

  it('izdanja istog turnira dijele ciklus, a razlikuju se sezonom', async () => {
    teamA = (await api('post', '/teams', org).send({ name: 'Zima A', captainId: cap1Id })).body.id;
    teamB = (await api('post', '/teams', org).send({ name: 'Zima B' })).body.id;
    const player = async (teamId: string, name: string, position: string, shirtNumber: number) =>
      (await api('post', `/teams/${teamId}/players`, org).send({ name, position, shirtNumber })).body.id as string;
    ivan = await player(teamA, 'Ivan Zima', 'FWD', 9);
    luka = await player(teamA, 'Luka Zima', 'MID', 8);
    petar = await player(teamB, 'Petar Led', 'FWD', 7);

    const prosla = await edition('Zimski turnir 2025', 2025, [teamA, teamB]);
    l25 = prosla.league.id; match25 = prosla.matchId;
    series = prosla.league.series_id;
    expect(series).toBeTruthy();
    expect(prosla.league.season).toBe(2025);
    expect(prosla.league.track_assists).toBe(true);

    const nova = await edition('Zimski turnir 2026', 2026, [teamA, teamB]);
    l26 = nova.league.id; match26 = nova.matchId;
    expect(nova.league.series_id).toBe(series);        // isti ciklus
    expect(nova.league.season).toBe(2026);

    // Liga zna za ostala izdanja istog turnira (prelazak na prošlogodišnju tablicu)
    const det = await api('get', `/leagues/${l26}`, viewer);
    expect(det.body.series_name).toBe('Zimski turnir');
    expect(det.body.editions.map((e: { season: number }) => e.season)).toEqual([2026, 2025]);

    // Dva izdanja istog turnira u istoj sezoni nemaju smisla
    const dup = await api('post', '/leagues', org).send({ name: 'Zimski turnir 2026 (opet)', seriesId: series, season: 2026 });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('SEASON_TAKEN');

    const list = await api('get', '/series', viewer);
    const s = list.body.find((x: { id: string }) => x.id === series);
    expect(s.editions).toHaveLength(2);
  });

  it('organizator bilježi gol sa strijelcem i asistencijom, rezultat se preračuna sam', async () => {
    const before = (await api('get', `/matches/${match25}/events`, org)).body as EventsPayload;
    expect(before.events).toHaveLength(0);
    expect(before.score.fromEvents).toEqual({ home: 0, away: 0 });
    expect(before.canEdit).toBe(true);
    // Sastavi obiju ekipa stižu uz tijek – iz njih se bira strijelac.
    expect(before.teams.home.players.length + before.teams.away.players.length).toBe(3);

    const homeIsA = before.match.home_team_id === teamA;
    const scorer = homeIsA ? ivan : petar;
    const assistant = homeIsA ? luka : null;

    const r = await api('post', `/matches/${match25}/events`, org)
      .send({ teamId: before.match.home_team_id, playerId: scorer, assistPlayerId: assistant, minute: 12 });
    expect(r.status).toBe(201);
    const p = r.body as EventsPayload;
    expect(p.events).toHaveLength(1);
    expect(p.events[0].minute).toBe(12);
    expect(p.score.fromEvents).toEqual({ home: 1, away: 0 });
    expect(p.score.matches).toBe(true);
    // Rezultat i status utakmice prate tijek
    expect(p.match.home_score).toBe(1);
    expect(p.match.away_score).toBe(0);
    expect(p.match.status).toBe('live');

    const ivanStat = p.stats.find((x) => x.playerId === scorer);
    expect(ivanStat).toMatchObject({ goals: 1, assists: 0, side: 'home' });
    if (assistant) expect(p.stats.find((x) => x.playerId === assistant)).toMatchObject({ goals: 0, assists: 1 });
  });

  it('strijelac mora biti u sastavu te ekipe, a autogol ide protivniku', async () => {
    const p = (await api('get', `/matches/${match25}/events`, org)).body as EventsPayload;
    const homeId = p.match.home_team_id, awayId = p.match.away_team_id;
    const homePlayer = p.teams.home.players[0].id, awayPlayer = p.teams.away.players[0].id;

    // igrač gostiju ne može zabiti za domaćina
    const wrong = await api('post', `/matches/${match25}/events`, org).send({ teamId: homeId, playerId: awayPlayer });
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe('PLAYER_WRONG_TEAM');

    // ekipa koja ne igra ovu utakmicu
    const foreign = (await api('post', '/teams', org).send({ name: 'Zima Strana' })).body.id;
    expect((await api('post', `/matches/${match25}/events`, org).send({ teamId: foreign })).body.code).toBe('TEAM_NOT_IN_MATCH');

    // autogol: gol se pripisuje gostima, a strijelac je igrač domaćina
    const og = await api('post', `/matches/${match25}/events`, org)
      .send({ teamId: awayId, type: 'own_goal', playerId: homePlayer, minute: 40 });
    expect(og.status).toBe(201);
    const after = og.body as EventsPayload;
    expect(after.score.fromEvents).toEqual({ home: 1, away: 1 });
    const own = after.stats.find((x) => x.playerId === homePlayer)!;
    expect(own.ownGoals).toBe(1);
    expect(own.side).toBe('home');          // autogol ostaje kod strijelčeve ekipe

    // autogol nema asistenciju
    const bad = await api('post', `/matches/${match25}/events`, org)
      .send({ teamId: awayId, type: 'own_goal', playerId: homePlayer, assistPlayerId: awayPlayer });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('NO_ASSIST_ON_OWN_GOAL');

    // zapis se može obrisati, rezultat se vrati
    const del = await api('delete', `/matches/${match25}/events/${after.events.find((e) => e.type === 'own_goal')!.id}`, org);
    expect(del.status).toBe(200);
    expect((del.body as EventsPayload).score.fromEvents).toEqual({ home: 1, away: 0 });
  });

  it('tijek unosi samo organizator, a svi ga vide', async () => {
    const p = (await api('get', `/matches/${match25}/events`, viewer)).body as EventsPayload;
    expect(p.canEdit).toBe(false);
    expect(p.events).toHaveLength(1);
    const teamId = p.match.home_team_id;
    expect((await api('post', `/matches/${match25}/events`, cap1).send({ teamId })).status).toBe(403);
    expect((await api('post', `/matches/${match25}/events`, ref).send({ teamId })).status).toBe(403);
    expect((await api('delete', `/matches/${match25}/events/${p.events[0].id}`, cap1)).status).toBe(403);
  });

  it('natjecanje bez asistencija ih ne prima', async () => {
    const l = await api('post', '/leagues', org).send({ name: 'Turnir bez asistencija', trackAssists: false });
    expect(l.body.track_assists).toBe(false);
    const t1 = (await api('post', '/teams', org).send({ name: 'Bez A' })).body.id;
    const t2 = (await api('post', '/teams', org).send({ name: 'Bez B' })).body.id;
    const p1 = (await api('post', `/teams/${t1}/players`, org).send({ name: 'Strijelac Prvi' })).body.id;
    const p2 = (await api('post', `/teams/${t1}/players`, org).send({ name: 'Asistent Drugi' })).body.id;
    await api('put', `/leagues/${l.body.id}/teams`, org).send({ teamIds: [t1, t2] });
    await api('post', `/leagues/${l.body.id}/generate`, org);
    const m = (await api('get', `/leagues/${l.body.id}/matches`, org)).body[0];

    const r = await api('post', `/matches/${m.id}/events`, org).send({ teamId: t1, playerId: p1, assistPlayerId: p2 });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('ASSISTS_OFF');
    // sam gol prolazi
    expect((await api('post', `/matches/${m.id}/events`, org).send({ teamId: t1, playerId: p1 })).status).toBe(201);
  });

  it('završena utakmica se ne mijenja sama, nego se rezultat prepisuje na zahtjev', async () => {
    // sudac zatvori rezultat 3:0, a u tijeku je zabilježen samo jedan gol
    const fin = await api('post', `/matches/${match25}/result`, org).send({
      opId: `op-tijek-${Date.now()}`, homeScore: 3, awayScore: 0, status: 'finished', recordedAt: new Date().toISOString(),
    });
    expect(fin.status).toBe(200);

    const p = (await api('get', `/matches/${match25}/events`, org)).body as EventsPayload;
    expect(p.score.recorded).toEqual({ home: 3, away: 0 });
    expect(p.score.fromEvents).toEqual({ home: 1, away: 0 });
    expect(p.score.matches).toBe(false);          // ne poklapa se -> organizator vidi upozorenje

    // novi zapis na završenoj utakmici ne dira potvrđeni rezultat
    const added = await api('post', `/matches/${match25}/events`, org)
      .send({ teamId: p.match.home_team_id, playerId: p.teams.home.players[0].id, minute: 70 });
    expect((added.body as EventsPayload).match.home_score).toBe(3);

    // dok ga organizator ne uskladi s tijekom
    const applied = await api('post', `/matches/${match25}/events/apply-score`, org);
    expect(applied.status).toBe(200);
    expect((applied.body as EventsPayload).match.home_score).toBe(2);
    expect((applied.body as EventsPayload).score.matches).toBe(true);
    expect((await api('post', `/matches/${match25}/events/apply-score`, cap1)).status).toBe(403);
  });

  it('strijelci natjecanja i učinak igrača kroz godine', async () => {
    // gol istog igrača i u novom izdanju turnira
    const p26 = (await api('get', `/matches/${match26}/events`, org)).body as EventsPayload;
    const side = p26.match.home_team_id === teamA ? p26.match.home_team_id : p26.match.away_team_id;
    expect((await api('post', `/matches/${match26}/events`, org)
      .send({ teamId: side, playerId: ivan, assistPlayerId: luka, minute: 5 })).status).toBe(201);

    const top = await api('get', `/leagues/${l26}/scorers`, viewer);
    expect(top.status).toBe(200);
    expect(top.body.trackAssists).toBe(true);
    const ivanRow = top.body.rows.find((r: { playerId: string }) => r.playerId === ivan);
    expect(ivanRow).toMatchObject({ playerName: 'Ivan Zima', goals: 1, assists: 0, matches: 1, teamName: 'Zima A' });
    expect(top.body.rows.find((r: { playerId: string }) => r.playerId === luka)).toMatchObject({ goals: 0, assists: 1 });

    // Statistika igrača kroz godine: po jedno izdanje turnira u svakoj sezoni, novije prvo.
    const stats = await api('get', `/players/${ivan}/stats`, viewer);
    expect(stats.status).toBe(200);
    expect(stats.body.player).toMatchObject({ name: 'Ivan Zima', teamName: 'Zima A', shirtNumber: 9 });
    const seasons = stats.body.seasons as { season: number; seriesName: string; goals: number; matches: number }[];
    expect(seasons.map((x) => x.season)).toEqual([2026, 2025]);
    expect(seasons.every((x) => x.seriesName === 'Zimski turnir')).toBe(true);
    expect(seasons[0]).toMatchObject({ goals: 1, assists: 0, matches: 1 });
    expect(stats.body.totals).toMatchObject({ goals: seasons.reduce((a, x) => a + x.goals, 0), editions: 2 });

    // Asistencija se vodi odvojeno od pogotka, po izdanju turnira
    const lukaStats = (await api('get', `/players/${luka}/stats`, viewer)).body;
    expect(lukaStats.seasons.find((x: { leagueId: string }) => x.leagueId === l26)).toMatchObject({ goals: 0, assists: 1, matches: 1 });

    // Igrač bez učinka nema sezona, ali ruta i dalje odgovara
    const bez = (await api('get', `/players/${petar}/stats`, viewer)).body;
    expect(bez.seasons).toEqual([]);
    expect(bez.totals).toMatchObject({ goals: 0, assists: 0, editions: 0 });
  });

  it('sezona i ciklus postojeće lige mogu se naknadno postaviti', async () => {
    const stara = await api('post', '/leagues', org).send({ name: 'Turnir iz arhive' });
    expect(stara.body.series_id).toBeNull();
    const r = await api('put', `/leagues/${stara.body.id}/season`, org)
      .send({ seriesName: 'Zimski turnir', season: 2024, seasonLabel: '2024/25', trackAssists: false });
    expect(r.status).toBe(200);
    expect(r.body.series_id).toBe(series);        // pridružen postojećem ciklusu
    expect(r.body.season_label).toBe('2024/25');
    expect((await api('put', `/leagues/${stara.body.id}/season`, cap1).send({ season: 2023 })).status).toBe(403);
    // zauzeta sezona istog ciklusa
    const clash = await api('put', `/leagues/${stara.body.id}/season`, org).send({ seriesId: series, season: 2025 });
    expect(clash.status).toBe(409);
  });
});

describe('formati turnira, vlasništvo i preglednost', () => {
  interface BracketMatch {
    id: string; bracketRound: number; slot: number; phase: string; label: string | null;
    homeTeamId: string | null; homeName: string | null; awayTeamId: string | null; awayName: string | null;
    homeSeed: number | null; awaySeed: number | null; status: string; needsWinner: boolean; winnerTeamId: string | null;
  }
  interface BracketView {
    rounds: { bracketRound: number; label: string; matches: BracketMatch[] }[];
    thirdPlace: BracketMatch | null;
    champion: { teamId: string; name: string } | null;
    thirdPlaceTeam: { teamId: string; name: string } | null;
  }

  let userToken = '', userId = '';
  let cupId = '';
  const cupTeams: string[] = [];

  /** Upis konačnog rezultata od voditelja turnira. */
  const finish = (matchId: string, home: number, away: number, token: string) =>
    api('post', `/matches/${matchId}/result`, token).send({
      opId: `op-${matchId}-${home}-${away}`, homeScore: home, awayScore: away,
      status: 'finished', recordedAt: new Date().toISOString(),
    });

  const bracket = async (leagueId: string, token: string) =>
    (await api('get', `/leagues/${leagueId}/bracket`, token)).body as BracketView;

  beforeAll(async () => {
    const u = await register('turnir@test.hr', 'Ivan Organizira');
    userToken = u.token; userId = u.user.id;
    expect(u.user.role).toBe('viewer');
  });

  it('obični korisnik napravi turnir i vodi ga – ali samo njega', async () => {
    const r = await api('post', '/leagues', userToken).send({
      name: 'Kup kvarta', format: 'knockout', thirdPlace: true, visibility: 'public',
    });
    expect(r.status).toBe(201);
    cupId = r.body.id;
    expect(r.body.owner_id).toBe(userId);
    expect(r.body.format).toBe('knockout');
    expect(r.body.can_manage).toBe(true);
    expect(typeof r.body.share_token).toBe('string');

    // Globalna uloga mu se nije promijenila.
    expect((await api('get', '/users', userToken)).status).toBe(403);
    // Na tuđem natjecanju nema ovlasti.
    const tudji = (await api('post', '/leagues', org).send({ name: 'Tuđi turnir' })).body;
    expect((await api('put', `/leagues/${tudji.id}/rules`, userToken)
      .send({ pointsWin: 3, pointsDraw: 1, pointsLoss: 0 })).status).toBe(403);
    // Svoje ekipe dodaje sam, bez organizatora sustava.
    for (const name of ['Kvart A', 'Kvart B', 'Kvart C', 'Kvart D']) {
      const t = await api('post', `/leagues/${cupId}/teams`, userToken).send({ name });
      expect(t.status).toBe(201);
      cupTeams.push(t.body.id);
    }
    expect((await api('post', `/leagues/${tudji.id}/teams`, userToken).send({ name: 'Ne može' })).status).toBe(403);
  });

  it('eliminacija: ždrijeb, prolazak dalje i utakmica za 3. mjesto', async () => {
    const g = await api('post', `/leagues/${cupId}/generate`, userToken);
    expect(g.status).toBe(201);
    // 4 ekipe: 2 polufinala + finale + utakmica za 3. mjesto.
    expect(g.body).toMatchObject({ leagueMatches: 0, knockoutMatches: 4 });

    const b0 = await bracket(cupId, userToken);
    expect(b0.rounds.map((r) => r.label)).toEqual(['Polufinale', 'Finale']);
    expect(b0.thirdPlace).not.toBeNull();
    const semis = b0.rounds[0].matches;
    expect(semis.map((m) => [m.homeSeed, m.awaySeed])).toEqual([[1, 4], [2, 3]]);
    // Finale i utakmica za 3. mjesto još nemaju ekipe – čekaju polufinala.
    expect(b0.rounds[1].matches[0].homeTeamId).toBeNull();

    // Prvo polufinale: domaćin prolazi.
    expect((await finish(semis[0].id, 2, 0, userToken)).status).toBe(200);
    // Drugo polufinale neriješeno -> nema pobjednika dok nema jedanaesteraca.
    expect((await finish(semis[1].id, 1, 1, userToken)).status).toBe(200);

    const b1 = await bracket(cupId, userToken);
    const final1 = b1.rounds[1].matches[0];
    expect(final1.homeTeamId).toBe(semis[0].homeTeamId);     // pobjednik prvog polufinala
    expect(final1.awayTeamId).toBeNull();                    // drugo polufinale još nije riješeno
    const open = b1.rounds[0].matches.find((m) => m.needsWinner);
    expect(open?.id).toBe(semis[1].id);

    // Isto javljaju i "stvari koje traže pažnju".
    const issues = (await api('get', `/leagues/${cupId}/issues`, userToken)).body as { issue: string }[];
    expect(issues.some((x) => x.issue === 'needs_winner')).toBe(true);

    // Jedanaesterci odlučuju.
    const pens = await api('put', `/matches/${semis[1].id}/penalties`, userToken).send({ homePens: 5, awayPens: 4 });
    expect(pens.status).toBe(200);
    expect((await api('put', `/matches/${semis[1].id}/penalties`, userToken)
      .send({ homePens: 3, awayPens: 3 })).status).toBe(400);

    const b2 = await bracket(cupId, userToken);
    const final2 = b2.rounds[1].matches[0];
    expect(final2.awayTeamId).toBe(semis[1].homeTeamId);
    // Gubitnici polufinala igraju za 3. mjesto.
    expect([b2.thirdPlace!.homeTeamId, b2.thirdPlace!.awayTeamId])
      .toEqual([semis[0].awayTeamId, semis[1].awayTeamId]);

    expect((await finish(final2.id, 3, 1, userToken)).status).toBe(200);
    expect((await finish(b2.thirdPlace!.id, 1, 0, userToken)).status).toBe(200);

    const b3 = await bracket(cupId, userToken);
    expect(b3.champion?.teamId).toBe(final2.homeTeamId);
    expect(b3.thirdPlaceTeam?.teamId).toBe(b2.thirdPlace!.homeTeamId);
  });

  it('kombinirani format: ligaška faza pa eliminacija najboljih', async () => {
    const l = (await api('post', '/leagues', userToken).send({
      name: 'Velika liga', format: 'hybrid', leagueMatches: 3, knockoutTeams: 2, thirdPlace: false,
    })).body;
    expect(l.format).toBe('hybrid');
    const ids: string[] = [];
    for (const name of ['Veliki A', 'Veliki B', 'Veliki C', 'Veliki D']) {
      ids.push((await api('post', `/leagues/${l.id}/teams`, userToken).send({ name })).body.id);
    }
    const g = await api('post', `/leagues/${l.id}/generate`, userToken);
    expect(g.status).toBe(201);
    // 4 ekipe x 3 kola = 6 utakmica ligaške faze, pa finale dvoje najboljih.
    expect(g.body).toMatchObject({ leagueMatches: 6, knockoutMatches: 1 });

    const b0 = await bracket(l.id, userToken);
    const finale = b0.rounds[0].matches[0];
    expect([finale.homeSeed, finale.awaySeed]).toEqual([1, 2]);
    expect(finale.homeTeamId).toBeNull();

    // Dok ligaška faza traje, eliminacija se ne popunjava.
    const early = await api('post', `/leagues/${l.id}/seed-knockout`, userToken).send({});
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('LEAGUE_PHASE_OPEN');

    const phase = ((await api('get', `/leagues/${l.id}/matches`, userToken)).body as any[])
      .filter((m) => m.phase === 'league');
    expect(phase).toHaveLength(6);
    // "Veliki A" dobiva sve svoje utakmice, "Veliki B" sve ostale -> prva dva mjesta.
    for (const m of phase) {
      const homeWins = m.home_team_id === ids[0] || (m.home_team_id === ids[1] && m.away_team_id !== ids[0]);
      expect((await finish(m.id, homeWins ? 2 : 0, homeWins ? 0 : 2, userToken)).status).toBe(200);
    }

    const table = (await api('get', `/leagues/${l.id}/standings`, userToken)).body as { teamId: string; played: number }[];
    expect(table.map((t) => t.teamId).slice(0, 2)).toEqual([ids[0], ids[1]]);
    expect(table[0].played).toBe(3);        // eliminacija se u tablicu ne broji

    // Kraj ligaške faze sam popuni eliminaciju.
    const b1 = await bracket(l.id, userToken);
    expect(b1.rounds[0].matches[0].homeTeamId).toBe(ids[0]);
    expect(b1.rounds[0].matches[0].awayTeamId).toBe(ids[1]);
  });

  it('privatni turnir vide samo voditelj i sudionici', async () => {
    const l = (await api('post', '/leagues', userToken).send({ name: 'Tajni turnir', visibility: 'private' })).body;
    expect((await api('get', `/leagues/${l.id}`, userToken)).status).toBe(200);
    // Tuđem korisniku turnir ne postoji – ni to se ne odaje.
    const hidden = await api('get', `/leagues/${l.id}`, cap1);
    expect(hidden.status).toBe(404);
    expect(hidden.body.code).toBe('LEAGUE_NOT_VISIBLE');
    expect(((await api('get', '/leagues', cap1)).body as any[]).some((x) => x.id === l.id)).toBe(false);
    expect(((await api('get', '/leagues', userToken)).body as any[]).some((x) => x.id === l.id)).toBe(true);
    // Globalni organizator vidi sve.
    expect((await api('get', `/leagues/${l.id}`, org)).status).toBe(200);
    // Prijava na turnir koji se ne smije ni vidjeti ne prolazi.
    expect((await api('post', '/applications', cap1).send({ leagueId: l.id, teamName: 'Nepozvani' })).status).toBe(404);
  });

  it('turnir preko poveznice otvara tko ima token, ali nije na popisu', async () => {
    const l = (await api('post', '/leagues', userToken).send({ name: 'Turnir na poveznicu' })).body;
    const v = await api('put', `/leagues/${l.id}/visibility`, userToken).send({ visibility: 'link' });
    expect(v.status).toBe(200);
    const token = v.body.share_token as string;
    expect(token).toBeTruthy();

    expect((await api('get', `/leagues/${l.id}`, cap1)).status).toBe(404);
    const shared = await api('get', `/leagues/${l.id}?token=${token}`, cap1);
    expect(shared.status).toBe(200);
    expect(shared.body.can_manage).toBe(false);
    expect(shared.body.share_token).toBeUndefined();        // token ne ide dalje od voditelja
    // Ni s poveznicom nije na javnom popisu…
    expect(((await api('get', '/leagues', cap1)).body as any[]).some((x) => x.id === l.id)).toBe(false);
    // …ali vlasnik ga mora naći među svojima.
    expect(((await api('get', '/leagues', userToken)).body as any[]).some((x) => x.id === l.id)).toBe(true);

    // Nova poveznica gasi staru.
    const rotated = await api('put', `/leagues/${l.id}/visibility`, userToken).send({ visibility: 'link', rotateToken: true });
    expect(rotated.body.share_token).not.toBe(token);
    expect((await api('get', `/leagues/${l.id}?token=${token}`, cap1)).status).toBe(404);
    expect((await api('get', `/leagues/${l.id}?token=${rotated.body.share_token}`, cap1)).status).toBe(200);
  });

  it('format se mijenja samo dok raspored nije generiran', async () => {
    const l = (await api('post', '/leagues', userToken).send({ name: 'Promjena formata' })).body;
    const t = await api('put', `/leagues/${l.id}/tournament`, userToken).send({ format: 'hybrid', leagueMatches: 2 });
    expect(t.status).toBe(200);
    expect(t.body).toMatchObject({ format: 'hybrid', league_matches: 2 });
    for (const name of ['Format A', 'Format B']) {
      await api('post', `/leagues/${l.id}/teams`, userToken).send({ name });
    }
    expect((await api('post', `/leagues/${l.id}/generate`, userToken)).status).toBe(201);
    const late = await api('put', `/leagues/${l.id}/tournament`, userToken).send({ format: 'league' });
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('FIXTURES_EXIST');
  });

  it('vlasnik turnira rješava prijave na svoj turnir, ali ne i na tuđi', async () => {
    const mine = (await api('post', '/leagues', userToken).send({ name: 'Prijave kod mene' })).body;
    const r = await api('post', '/applications', cap1).send({ leagueId: mine.id, teamId: null, teamName: 'Prijavljeni kvart' });
    expect(r.status).toBe(201);
    // Vlasnik vidi prijavu i odlučuje o njoj.
    expect(((await api('get', `/applications?leagueId=${mine.id}`, userToken)).body as any[])).toHaveLength(1);
    expect((await api('post', `/applications/${r.body.id}/approve`, userToken).send({})).status).toBe(200);
    expect(((await api('get', `/leagues/${mine.id}`, userToken)).body.teams as any[]).map((t) => t.name))
      .toContain('Prijavljeni kvart');

    // O tuđoj prijavi ne odlučuje.
    const tudji = (await api('post', '/leagues', org).send({ name: 'Tuđe prijave' })).body;
    const r2 = await api('post', '/applications', cap1).send({ leagueId: tudji.id, teamName: 'Druga ekipa' });
    expect(r2.status).toBe(201);
    const no = await api('post', `/applications/${r2.body.id}/approve`, userToken).send({});
    expect(no.status).toBe(403);
    expect(no.body.code).toBe('NOT_LEAGUE_MANAGER');
  });
});

describe('jedna prijava po korisniku na natjecanje', () => {
  let leagueId = '', token = '';

  beforeAll(async () => {
    leagueId = (await api('post', '/leagues', org).send({ name: 'Turnir bez spama' })).body.id;
    token = (await register('spamer@test.hr', 'Stjepan Spamer')).token;
  });

  it('druga prijava s novom ekipom se odbija dok prva čeka ili je prihvaćena', async () => {
    const first = await api('post', '/applications', token).send({ leagueId, teamName: 'Spam FC 1' });
    expect(first.status).toBe(201);
    const second = await api('post', '/applications', token).send({ leagueId, teamName: 'Spam FC 2' });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('ALREADY_APPLIED');
    // Odbijena prijava nije ostavila ekipu za sobom.
    expect((await pool.query('SELECT 1 FROM teams WHERE name = $1', ['Spam FC 2'])).rowCount).toBe(0);

    const l = (await api('get', `/leagues/${leagueId}`, token)).body;
    expect(l.my_application).toMatchObject({ id: first.body.id, status: 'pending', team_name: 'Spam FC 1' });
    expect(l.can_apply).toBe(false);

    expect((await api('post', `/applications/${first.body.id}/approve`, org).send({})).status).toBe(200);
    const after = await api('post', '/applications', token).send({ leagueId, teamName: 'Spam FC 3' });
    expect(after.body.code).toBe('ALREADY_APPLIED');
    expect(after.body.error).toContain('već u ovom natjecanju');
  });

  it('nakon povlačenja ili odbijanja smije ponovno, ali ne beskonačno', async () => {
    const other = (await api('post', '/leagues', org).send({ name: 'Turnir s ponovnim pokušajima' })).body.id;
    const a1 = await api('post', '/applications', token).send({ leagueId: other, teamName: 'Pokušaj Jedan' });
    expect((await api('delete', `/applications/${a1.body.id}`, token)).status).toBe(204);
    const a2 = await api('post', '/applications', token).send({ leagueId: other, teamName: 'Pokušaj Dva' });
    expect(a2.status).toBe(201);
    expect((await api('post', `/applications/${a2.body.id}/reject`, org).send({ note: 'Nepotpun sastav.' })).status).toBe(200);
    const a3 = await api('post', '/applications', token).send({ leagueId: other, teamName: 'Pokušaj Tri' });
    expect(a3.status).toBe(201);
    expect((await api('delete', `/applications/${a3.body.id}`, token)).status).toBe(204);

    const l = (await api('get', `/leagues/${other}`, token)).body;
    expect(l.my_application).toBeNull();
    expect(l.can_apply).toBe(false);
    const a4 = await api('post', '/applications', token).send({ leagueId: other, teamName: 'Pokušaj Četiri' });
    expect(a4.status).toBe(409);
    expect(a4.body.code).toBe('APPLICATION_LIMIT');
  });

  it('istodobne prijave istog korisnika: prolazi točno jedna', async () => {
    const racer = (await register('istodobni@test.hr', 'Iva Istodobna')).token;
    const lid = (await api('post', '/leagues', org).send({ name: 'Turnir za utrku' })).body.id;
    const all = await Promise.all([1, 2, 3, 4, 5].map((i) =>
      api('post', '/applications', racer).send({ leagueId: lid, teamName: `Utrka ${i}` })));
    expect(all.filter((r) => r.status === 201)).toHaveLength(1);
    expect(all.filter((r) => r.status === 409)).toHaveLength(4);
    expect((await pool.query(`SELECT 1 FROM teams WHERE name LIKE 'Utrka %'`)).rowCount).toBe(1);
  });
});

describe('testne ekipe sa sastavom (npm run seed:teams)', () => {
  it('upisuje ekipe s punim sastavom i ne duplicira ih pri ponovnom pokretanju', async () => {
    const prvi = await addDemoTeams(pool, [cap1Id]);
    expect(prvi.length).toBeGreaterThanOrEqual(4);
    expect(prvi.every((t) => t.id && t.players === 13)).toBe(true);

    // Prva ekipa dobiva zadanog kapetana, ostale ostaju slobodne.
    const kapetan = await pool.query('SELECT captain_id FROM teams WHERE id = $1', [prvi[0].id]);
    expect(kapetan.rows[0].captain_id).toBe(cap1Id);

    // Sastav je stvarno upisan: jedan vratar i jedanaestorica u prvoj postavi.
    const sastav = (await api('get', `/teams/${prvi[0].id}`, org)).body.players as any[];
    expect(sastav).toHaveLength(13);
    expect(sastav.filter((p) => p.position === 'GK')).toHaveLength(1);
    expect(sastav.filter((p) => p.starter)).toHaveLength(11);
    expect(new Set(sastav.map((p) => p.shirtNumber)).size).toBe(13);

    // Drugo pokretanje ništa ne dodaje i ne ruši se na jedinstvenom imenu.
    const drugi = await addDemoTeams(pool, [cap1Id]);
    expect(drugi.every((t) => t.id === null)).toBe(true);
    const broj = await pool.query('SELECT count(*)::int AS n FROM teams WHERE name = $1', [prvi[0].name]);
    expect(broj.rows[0].n).toBe(1);
  });
});

describe('početak i kraj utakmice (nadoknada)', () => {
  let n = 0;
  const ago = (min: number) => new Date(Date.now() - min * 60_000);
  const near = (a: string | Date, b: Date, ms = 15_000) => Math.abs(+new Date(a) - +b) < ms;
  const bookingEnd = async (matchId: string) =>
    (await pool.query('SELECT upper(during) AS e FROM bookings WHERE match_id = $1', [matchId])).rows[0].e as Date;

  /** Natjecanje s jednom utakmicom zakazanom prije `startMinAgo` minuta – upisan je samo početak. */
  async function scheduled(startMinAgo: number, matchMinutes?: number) {
    const name = `Nadoknada ${++n}`;
    // Svaka utakmica na svom terenu, da se termini testova ne preklapaju.
    const venue = (await api('post', '/venues', org).send({ name: `Teren ${name}`, kind: 'teren' })).body.id as string;
    const l = (await api('post', '/leagues', org).send({ name })).body;
    if (matchMinutes) {
      expect((await api('put', `/leagues/${l.id}/format`, org).send({ outfieldPlayers: 10, hasGoalkeeper: true, matchMinutes })).body.match_minutes).toBe(matchMinutes);
    }
    for (const t of ['A', 'B']) await api('post', `/leagues/${l.id}/teams`, org).send({ name: `${name} ${t}` });
    expect((await api('post', `/leagues/${l.id}/generate`, org)).status).toBe(201);
    const m = (await api('get', `/leagues/${l.id}/matches`, org)).body[0];
    const startsAt = ago(startMinAgo);
    const s = await api('put', `/matches/${m.id}/schedule`, org).send({ venueId: venue, startsAt: startsAt.toISOString() });
    expect(s.status).toBe(200);
    return { id: m.id as string, startsAt, endsAt: new Date(s.body.ends_at), venue };
  }

  it('termin se zadaje samo početkom; teren se zauzme za trajanje utakmice natjecanja', async () => {
    const m = await scheduled(-600, 50);   // za 10 sati, utakmica od 50 minuta
    expect(+m.endsAt - +m.startsAt).toBe(50 * 60_000);
    expect(+(await bookingEnd(m.id))).toBe(+m.endsAt);
  });

  it('raniji kraj oslobađa teren; rezultat ostaje onaj iz zabilježenih golova', async () => {
    const m = await scheduled(30);           // počela prije 30 min, zakazano 90 min
    const st = await api('post', `/matches/${m.id}/start`, org).send({ at: ago(28).toISOString() });
    expect(st.status).toBe(200);
    expect(st.body).toMatchObject({ status: 'live', home_score: 0, away_score: 0 });
    expect(near(st.body.kickoff_at, ago(28))).toBe(true);

    const d = (await api('get', `/matches/${m.id}/events`, org)).body;
    await api('post', `/matches/${m.id}/events`, org).send({ teamId: d.teams.away.id, minute: 12 });

    const fin = await api('post', `/matches/${m.id}/finish`, org).send({});
    expect(fin.status).toBe(200);
    expect(fin.body.match).toMatchObject({ status: 'finished', home_score: 0, away_score: 1 });
    expect(near(fin.body.match.finished_at, new Date())).toBe(true);
    // Termin je skraćen na stvarno trajanje – teren je odmah slobodan.
    expect(near(fin.body.match.ends_at, new Date())).toBe(true);
    expect(near(await bookingEnd(m.id), new Date())).toBe(true);
    expect((await api('post', `/matches/${m.id}/finish`, org).send({})).body.code).toBe('MATCH_FINISHED');
  });

  it('nadoknada produži termin ako je teren poslije slobodan', async () => {
    const m = await scheduled(95);           // 90 min je prošlo prije 5 minuta
    await api('post', `/matches/${m.id}/start`, org).send({});
    const fin = await api('post', `/matches/${m.id}/finish`, org).send({ homeScore: 2, awayScore: 2 });
    expect(fin.body.match).toMatchObject({ home_score: 2, away_score: 2 });
    expect(near(fin.body.match.ends_at, new Date())).toBe(true);
    expect(+(await bookingEnd(m.id))).toBeGreaterThan(+m.endsAt);
  });

  it('ako je teren poslije zauzet, ostaje zakazani termin, a stvarni kraj se ipak zabilježi', async () => {
    const m = await scheduled(100);          // kraj je bio prije 10 minuta
    // Teren je odmah nakon zakazanog kraja zauzet (upis izravno: API ne prima rezervaciju u prošlosti).
    await pool.query(
      `INSERT INTO bookings(venue_id, user_id, title, during) VALUES ($1, $2, 'Trening', tstzrange($3, $4, '[)'))`,
      [m.venue, cap1Id, m.endsAt, ago(-60)]);
    const fin = await api('post', `/matches/${m.id}/finish`, org).send({});
    expect(fin.status).toBe(200);
    expect(+new Date(fin.body.match.ends_at)).toBe(+m.endsAt);
    expect(near(fin.body.match.finished_at, new Date())).toBe(true);
    // Bez stisnutog početka uzima se zakazani.
    expect(+new Date(fin.body.match.kickoff_at)).toBe(+m.startsAt);
  });

  it('rezultat upisan satima kasnije ne pravi utakmicu od nekoliko sati', async () => {
    const m = await scheduled(300);
    const fin = await api('post', `/matches/${m.id}/finish`, org).send({ homeScore: 1, awayScore: 0 });
    expect(+new Date(fin.body.match.finished_at)).toBe(+m.endsAt);
    expect(+new Date(fin.body.match.ends_at)).toBe(+m.endsAt);
  });

  it('početak i kraj smiju voditelj i dodijeljeni sudac, drugi ne', async () => {
    const m = await scheduled(20);
    expect((await api('post', `/matches/${m.id}/start`, viewer).send({})).status).toBe(403);
    expect((await api('post', `/matches/${m.id}/halftime`, viewer).send({})).status).toBe(403);
    await api('put', `/matches/${m.id}/referee`, org).send({ refereeId: refId });
    const ev = (await api('get', `/matches/${m.id}/events`, ref)).body;
    expect(ev.canEdit).toBe(false);
    expect(ev.canScore).toBe(true);
    expect((await api('get', `/matches/${m.id}/events`, viewer)).body.canScore).toBe(false);
    const listed = ((await api('get', '/matches?mine=true', ref)).body as any[]).find((x) => x.id === m.id);
    expect(listed.can_score).toBe(true);
    expect((await api('post', `/matches/${m.id}/start`, ref).send({})).status).toBe(200);
    expect((await api('post', `/matches/${m.id}/finish`, ref).send({})).body.match.status).toBe('finished');
  });

  it('početak se smije najaviti unaprijed; utakmica sama krene kad dođe vrijeme', async () => {
    const m = await scheduled(-600);         // za 10 sati, termin 90 min
    const at = ago(-615);                    // kasni 15 min
    const st = await api('post', `/matches/${m.id}/start`, org).send({ at: at.toISOString() });
    expect(st.status).toBe(200);
    expect(st.body).toMatchObject({ status: 'scheduled', home_score: null, away_score: null });
    expect(+new Date(st.body.kickoff_at)).toBe(+at);
    // Najavljeni početak vide svi, i u popisu utakmica.
    const shown = (await api('get', `/matches/${m.id}/events`, viewer)).body.match;
    expect(+new Date(shown.kickoff_at)).toBe(+at);
    expect(shown.status).toBe('scheduled');

    expect((await api('post', `/matches/${m.id}/start`, org).send({ at: ago(-700).toISOString() })).body.code).toBe('KICKOFF_AFTER_SLOT');
    expect((await api('post', `/matches/${m.id}/start`, org).send({ at: ago(-60 * 24 * 31).toISOString() })).body.code).toBe('KICKOFF_TOO_FAR');
    expect((await api('post', `/matches/${m.id}/halftime`, org).send({})).body.code).toBe('MATCH_NOT_STARTED');

    // Došlo je vrijeme: utakmica je "uživo" čim je netko otvori (ili je periodička provjera pokrene).
    await pool.query(`UPDATE matches SET kickoff_at = now() - interval '1 minute' WHERE id = $1`, [m.id]);
    const live = (await api('get', `/matches/${m.id}/events`, viewer)).body.match;
    expect(live).toMatchObject({ status: 'live', home_score: 0, away_score: 0 });
  });

  it('slučajno stisnut početak može se pomaknuti unaprijed dok se ništa nije dogodilo', async () => {
    const m = await scheduled(10);
    expect((await api('post', `/matches/${m.id}/start`, org).send({})).body.status).toBe('live');
    const back = await api('post', `/matches/${m.id}/start`, org).send({ at: ago(-10).toISOString() });
    expect(back.body).toMatchObject({ status: 'scheduled', home_score: null });

    await api('post', `/matches/${m.id}/start`, org).send({});
    const d = (await api('get', `/matches/${m.id}/events`, org)).body;
    await api('post', `/matches/${m.id}/events`, org).send({ teamId: d.teams.home.id, minute: 1 });
    expect((await api('post', `/matches/${m.id}/start`, org).send({ at: ago(-10).toISOString() })).body.code).toBe('MATCH_UNDERWAY');
  });

  it('poluvrijeme i gol u sudačkoj nadoknadi (45+2)', async () => {
    const m = await scheduled(60);
    await api('post', `/matches/${m.id}/start`, org).send({ at: ago(58).toISOString() });
    expect((await api('post', `/matches/${m.id}/second-half`, org).send({})).body.code).toBe('NO_HALFTIME');
    expect((await api('post', `/matches/${m.id}/halftime`, org).send({ at: ago(-10).toISOString() })).body.code).toBe('HALF_IN_FUTURE');

    const ht = await api('post', `/matches/${m.id}/halftime`, org).send({ at: ago(10).toISOString() });   // 45+3
    expect(ht.status).toBe(200);
    expect(near(ht.body.halftime_at, ago(10))).toBe(true);
    expect((await api('post', `/matches/${m.id}/start`, org).send({ at: ago(5).toISOString() })).body.code).toBe('KICKOFF_AFTER_HALFTIME');
    const sh = await api('post', `/matches/${m.id}/second-half`, org).send({});
    expect(near(sh.body.second_half_at, new Date())).toBe(true);
    expect((await api('post', `/matches/${m.id}/halftime`, org).send({})).body.code).toBe('SECOND_HALF_STARTED');

    const d = (await api('get', `/matches/${m.id}/events`, org)).body;
    await api('post', `/matches/${m.id}/events`, org).send({ teamId: d.teams.home.id, minute: 46 });
    const r = await api('post', `/matches/${m.id}/events`, org).send({ teamId: d.teams.away.id, minute: 45, addedMinute: 2 });
    expect(r.status).toBe(201);
    // 45+2 je odigrana prije 46. minute.
    expect(r.body.events.map((e: { minute: number; addedMinute: number | null }) => [e.minute, e.addedMinute])).toEqual([[45, 2], [46, null]]);
    expect((await api('post', `/matches/${m.id}/events`, org).send({ teamId: d.teams.home.id, addedMinute: 2 })).status).toBe(400);
    expect((await api('post', `/matches/${m.id}/events`, org).send({ teamId: d.teams.home.id, minute: 90, addedMinute: 31 })).status).toBe(400);

    expect((await api('post', `/matches/${m.id}/finish`, org).send({})).body.match).toMatchObject({ status: 'finished', home_score: 1, away_score: 1 });
    expect((await api('post', `/matches/${m.id}/halftime`, org).send({})).body.code).toBe('MATCH_FINISHED');
  });

  it('sudački unos konačnog rezultata s mobitela (i offline) bilježi kraj u trenutku unosa', async () => {
    const m = await scheduled(40);
    const op = (status: 'live' | 'finished', min: number, h: number) => ({
      opId: `clock-${status}-${m.id}`, homeScore: h, awayScore: 0, status, recordedAt: ago(min).toISOString(),
    });
    await api('post', `/matches/${m.id}/result`, org).send(op('live', 38, 0));
    await api('post', `/matches/${m.id}/result`, org).send(op('finished', 3, 1));
    const row = (await pool.query('SELECT kickoff_at, finished_at, ends_at FROM matches WHERE id = $1', [m.id])).rows[0];
    expect(near(row.kickoff_at, ago(38))).toBe(true);
    expect(near(row.finished_at, ago(3))).toBe(true);
    expect(near(row.ends_at, ago(3))).toBe(true);
  });
});
