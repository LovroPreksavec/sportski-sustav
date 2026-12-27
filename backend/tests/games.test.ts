import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { migrate } from '../src/migrate.js';
import { pool } from '../src/db.js';
import { outbox } from '../src/lib/mail.js';
import { peekCaptchaAnswer } from '../src/lib/captcha.js';

/** Utakmice izvan turnira: dostupnost, pozivi po imenu, u okolici i poveznicom. */
const app = createApp();
const api = (m: 'get' | 'post' | 'put' | 'patch' | 'delete', url: string, token?: string) => {
  const r = request(app)[m](`/api${url}`);
  return token ? r.set('Authorization', `Bearer ${token}`) : r;
};
const future = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

async function register(email: string, name: string) {
  const c = await api('get', '/auth/captcha');
  const r = await api('post', '/auth/register').send({
    email, name, password: 'lozinka123', captchaId: c.body.id, captchaAnswer: peekCaptchaAnswer(c.body.id),
  });
  expect(r.status).toBe(201);
  const token = [...outbox].reverse().find((x) => x.to === email)!.text.match(/potvrda-emaila\?token=([\w-]+)/)![1];
  const v = await api('post', '/auth/verify-email').send({ token });
  expect(v.status).toBe(200);
  return v.body as { token: string; user: { id: string } };
}

let owner = '', ana = '', anaId = '', ivo = '', ivoId = '', far = '';

beforeAll(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate();
  await register('org@test.hr', 'Organizator');   // prvi račun postaje organizator sustava
  owner = (await register('vlasnik@test.hr', 'Vlasnik Turnira')).token;
  ({ token: ana, user: { id: anaId } } = await register('ana@test.hr', 'Ana Anić'));
  ({ token: ivo, user: { id: ivoId } } = await register('ivo@test.hr', 'Ivo Ivić'));
  far = (await register('daleko@test.hr', 'Daleki Igrač')).token;
});
afterAll(() => pool.end());

describe('utakmice izvan turnira', () => {
  // Zagreb (centar), Novi Zagreb (~4 km) i Split (~260 km).
  const ZG = { lat: 45.8131, lng: 15.9775 };
  const NZG = { lat: 45.7781, lng: 15.9880 };
  const ST = { lat: 43.5081, lng: 16.4402 };
  let gameId = '', shareUrl = '';

  it('dostupnost traži lokaciju, a sprema je zaokruženu i ne vraća je', async () => {
    const bad = await api('put', '/availability', ana).send({ available: true });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('LOCATION_REQUIRED');
    const r = await api('put', '/availability', ana).send({ available: true, hours: 2, ...NZG, invitable: true });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ invitable: true, hasLocation: true });
    expect(r.body.lat).toBeUndefined();
    const db = (await pool.query('SELECT avail_lat, avail_lng FROM users WHERE id = $1', [anaId])).rows[0];
    expect(db).toEqual({ avail_lat: '45.78', avail_lng: '15.99' });
    expect((await api('put', '/availability', far).send({ available: true, ...ST })).status).toBe(200);
  });

  it('po imenu se nalazi samo onaj tko je to dopustio', async () => {
    const r = await api('get', '/availability/people?q=an', owner);
    expect(r.body).toEqual([{ id: anaId, name: 'Ana Anić', available: true }]);
    expect((await api('get', '/availability/people?q=Ivo', owner)).body).toEqual([]);
    expect((await api('get', '/availability/people?q=a', owner)).body).toEqual([]);
  });

  it('organizator pravi utakmicu i zove po imenu; tko to nije dopustio ne dobiva poziv', async () => {
    const past = await api('post', '/games', owner).send({ title: 'Mali nogomet', startsAt: future(-2), place: 'Jarun', playersNeeded: 2 });
    expect(past.body.code).toBe('GAME_IN_PAST');
    const g = await api('post', '/games', owner).send({
      title: 'Mali nogomet', startsAt: future(3), place: 'Igralište Jarun', ...ZG, playersNeeded: 2, openNearby: false,
    });
    expect(g.status).toBe(201);
    expect(g.body).toMatchObject({ isOrganizer: true, accepted: 0, spotsLeft: 2, nearbySendsLeft: 3 });
    gameId = g.body.id; shareUrl = g.body.shareUrl;
    expect(shareUrl).toMatch(new RegExp(`/igre/${gameId}\\?token=[0-9a-f]{32}$`));

    const inv = await api('post', `/games/${gameId}/invite`, owner).send({ userIds: [anaId, ivoId] });
    expect(inv.body.invited).toBe(1);   // Ivo nije dopustio pozive po imenu
    expect((await api('post', `/games/${gameId}/invite`, ana).send({ userIds: [ivoId] })).status).toBe(403);

    const bell = (await api('get', '/notifications', ana)).body.items[0];
    expect(bell).toMatchObject({ kind: 'game_invite', link: `/igre/${gameId}` });
    expect(bell.title).toContain('Vlasnik Turnira');
  });

  it('zatvorena utakmica: bez poziva ili poveznice se ne vidi', async () => {
    expect((await api('get', `/games/${gameId}`, ivo)).status).toBe(404);
    const token = new URL(shareUrl).searchParams.get('token')!;
    const seen = await api('get', `/games/${gameId}?token=${token}`, ivo);
    expect(seen.status).toBe(200);
    expect(seen.body.shareUrl).toBeNull();
    // Javlja se preko poveznice.
    const r = await api('post', `/games/${gameId}/respond`, ivo).send({ accept: true, token });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ myStatus: 'accepted', accepted: 1, spotsLeft: 1 });
    expect((await api('get', `/games/${gameId}`, ivo)).body.shareUrl).toBe(shareUrl);
  });

  it('kad se mjesta popune, sljedeći ne može doći; organizator dobiva odgovore', async () => {
    expect((await api('post', `/games/${gameId}/respond`, ana).send({ accept: true })).status).toBe(200);
    const token = new URL(shareUrl).searchParams.get('token')!;
    const full = await api('post', `/games/${gameId}/respond`, far).send({ accept: true, token });
    expect(full.status).toBe(409);
    expect(full.body.code).toBe('GAME_FULL');

    const g = await api('get', `/games/${gameId}`, owner);
    expect(g.body.players.map((p: { name: string; status: string }) => [p.name, p.status]).sort())
      .toEqual([['Ana Anić', 'accepted'], ['Ivo Ivić', 'accepted']]);
    const kinds = (await api('get', '/notifications', owner)).body.items.map((x: { kind: string }) => x.kind);
    expect(kinds.filter((k: string) => k === 'game_response')).toHaveLength(2);

    // Odustajanje oslobađa mjesto.
    const left = await api('post', `/games/${gameId}/respond`, ivo).send({ accept: false });
    expect(left.body).toMatchObject({ myStatus: 'declined', accepted: 1 });
  });

  it('istodobna javljanja ne zauzmu više mjesta nego što ih ima', async () => {
    const g = (await api('post', '/games', owner).send({
      title: 'Brza', startsAt: future(2), place: 'Jarun', playersNeeded: 1, openNearby: true,
    })).body;
    const rs = await Promise.all([ana, ivo, far].map((t) => api('post', `/games/${g.id}/respond`, t).send({ accept: true })));
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect((await api('get', `/games/${g.id}`, owner)).body.accepted).toBe(1);
  });

  it('poziv u okolici ide samo dostupnima unutar radijusa, najviše tri puta', async () => {
    const g = (await api('post', '/games', owner).send({
      title: 'Večernji nogomet', startsAt: future(4), place: 'Jarun', ...ZG, playersNeeded: 5,
    })).body;
    expect((await api('post', `/games/${g.id}/invite-nearby`, owner).send({ radiusKm: 7 })).status).toBe(400);
    const r = await api('post', `/games/${g.id}/invite-nearby`, owner).send({ radiusKm: 10 });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ invited: 1, sendsLeft: 2 });   // Ana (~4 km); Split je predaleko, Ivo nije dostupan
    const players = (await api('get', `/games/${g.id}`, owner)).body.players;
    expect(players).toEqual([{ id: anaId, name: 'Ana Anić', status: 'invited', source: 'nearby' }]);

    // Ana tu utakmicu vidi među pozivima, s približnom udaljenošću (iz zaokruženih lokacija: ~3 km).
    const list = (await api('get', '/games', ana)).body;
    expect(list.invited.find((x: { id: string }) => x.id === g.id).distanceKm).toBe(3);
    // Ponovno slanje ne zove iste ljude dvaput.
    expect((await api('post', `/games/${g.id}/invite-nearby`, owner).send({ radiusKm: 25 })).body.invited).toBe(0);
    await api('post', `/games/${g.id}/invite-nearby`, owner).send({ radiusKm: 25 });
    const last = await api('post', `/games/${g.id}/invite-nearby`, owner).send({ radiusKm: 25 });
    expect(last.status).toBe(429);
  });

  it('otvorene utakmice u okolici vidi dostupan igrač; otkazivanje javlja pozvanima', async () => {
    const g = (await api('post', '/games', owner).send({
      title: 'Otvoreni termin', startsAt: future(5), place: 'Jarun', ...ZG, playersNeeded: 3,
    })).body;
    const nearby = (await api('get', '/games?radius=10', ana)).body.nearby.map((x: { id: string }) => x.id);
    expect(nearby).toContain(g.id);
    expect((await api('get', '/games?radius=10', far)).body.nearby).toEqual([]);

    await api('post', `/games/${g.id}/respond`, ana).send({ accept: true });
    expect((await api('post', `/games/${g.id}/cancel`, ana)).status).toBe(403);
    const c = await api('post', `/games/${g.id}/cancel`, owner);
    expect(c.body.status).toBe('cancelled');
    expect((await api('get', '/notifications', ana)).body.items[0]).toMatchObject({ kind: 'game_cancelled', link: `/igre/${g.id}` });
    expect((await api('post', `/games/${g.id}/respond`, ivo).send({ accept: true })).body.code).toBe('GAME_CANCELLED');
  });

  it('nedostupan više ne prima pozive u okolici', async () => {
    const r = await api('put', '/availability', ana).send({ available: false });
    expect(r.body).toMatchObject({ availableUntil: null, hasLocation: false });
    const g = (await api('post', '/games', owner).send({ title: 'Još jedna', startsAt: future(6), place: 'Jarun', ...ZG, playersNeeded: 2 })).body;
    expect((await api('post', `/games/${g.id}/invite-nearby`, owner).send({ radiusKm: 25 })).body.invited).toBe(0);
  });
});
