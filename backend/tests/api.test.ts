import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { migrate } from '../src/migrate.js';
import { pool } from '../src/db.js';
import { outbox } from '../src/lib/mail.js';
import { sendDueReminders } from '../src/lib/reminders.js';

const app = createApp();
const api = (m: 'get' | 'post' | 'put' | 'patch' | 'delete', url: string, token?: string) => {
  const r = request(app)[m](`/api${url}`);
  return token ? r.set('Authorization', `Bearer ${token}`) : r;
};

let org = '', cap1 = '', cap2 = '', ref = '', refId = '', cap1Id = '';
let venueId = '', qr = '';
const future = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

/** Token iz zadnjeg maila za potvrdu poslanog na adresu. */
const mailToken = (email: string) => {
  const m = [...outbox].reverse().find((x) => x.to === email);
  return m?.text.match(/potvrda-emaila\?token=([\w-]+)/)?.[1] ?? '';
};

/** Registracija + potvrda emaila (poveznica iz maila) => prijavljeni korisnik. */
async function register(email: string, name: string) {
  const r = await api('post', '/auth/register').send({ email, name, password: 'lozinka123' });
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
  const r1 = await register('k1@test.hr', 'Kapetan Jedan');
  cap1 = r1.token; cap1Id = r1.user.id;
  cap2 = (await register('k2@test.hr', 'Kapetan Dva')).token;
  const r = await register('sudac@test.hr', 'Sudac Marko');
  ref = r.token; refId = r.user.id;
  expect((await api('patch', `/users/${refId}/role`, org).send({ role: 'referee' })).status).toBe(200);
  ref = (await api('post', '/auth/login').send({ email: 'sudac@test.hr', password: 'lozinka123' })).body.token;
  const v = await api('post', '/venues', org).send({ name: 'Dvorana A', kind: 'dvorana' });
  venueId = v.body.id; qr = v.body.qr_token;
});
afterAll(() => pool.end());

describe('potvrda emaila', () => {
  it('bez potvrde nema prijave; poveznica iz maila potvrđuje i prijavljuje', async () => {
    const r = await api('post', '/auth/register').send({ email: 'Novi@Test.hr', name: 'Novi Korisnik', password: 'lozinka123' });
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
    expect(v.body.user.role).toBe('captain');
    // jednokratan
    expect((await api('post', '/auth/verify-email').send({ token: second })).status).toBe(400);
    expect((await api('post', '/auth/login').send({ email: 'novi@test.hr', password: 'lozinka123' })).status).toBe(200);
  });

  it('isti email ne može dvaput; resend za nepostojeći email ne otkriva ništa', async () => {
    const r = await api('post', '/auth/register').send({ email: 'org@test.hr', name: 'Netko', password: 'lozinka123' });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('EMAIL_TAKEN');
    expect((await api('post', '/auth/resend-verification').send({ email: 'nema@test.hr' })).status).toBe(204);
    expect((await api('post', '/auth/verify-email').send({ token: 'x'.repeat(43) })).status).toBe(400);
  });
});

describe('role-based pristup', () => {
  it('bez tokena je 401', async () => { expect((await api('get', '/venues')).status).toBe(401); });
  it('kapetan ne može kreirati teren ni ligu', async () => {
    expect((await api('post', '/venues', cap1).send({ name: 'X Teren' })).status).toBe(403);
    expect((await api('post', '/leagues', cap1).send({ name: 'Liga' })).status).toBe(403);
  });
  it('kapetan ne vidi QR tokene terena', async () => {
    const r = await api('get', '/venues', cap1);
    expect(r.body[0].qr_token).toBeUndefined();
  });
  it('sudac ne može rezervirati teren', async () => {
    const r = await api('post', '/bookings', ref).send({ venueId, startsAt: future(48), endsAt: future(49) });
    expect(r.status).toBe(403);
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
    expect((await api('post', '/auth/register').send({ email: 'brisi@test.hr', name: 'Opet Ja', password: 'lozinka123' })).status).toBe(201);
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

describe('obavijesti izvan aplikacije (email)', () => {
  /** Mailovi za jednog primatelja, vezani uz konkretnu utakmicu (po nazivu ekipe) i vrstu. */
  const mailsTo = (email: string, subjectPart: string, marker: string) =>
    outbox.filter((m) => m.to === email && m.subject.includes(subjectPart) && (m.subject + m.text).includes(marker));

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
