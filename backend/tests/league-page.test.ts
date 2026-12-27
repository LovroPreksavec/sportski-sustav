import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { migrate } from '../src/migrate.js';
import { pool } from '../src/db.js';
import { outbox } from '../src/lib/mail.js';
import { peekCaptchaAnswer } from '../src/lib/captcha.js';

/** Stranica turnira: opis, lokacija, naslovna slika i slike u opisu. */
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

// Najmanji ispravan PNG (1×1) i nešto što se samo predstavlja kao slika.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const FAKE = Buffer.from('<html><script>alert(1)</script></html>');

let owner = '', ana = '';
let leagueId = '';

beforeAll(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate();
  await register('org@test.hr', 'Organizator');   // prvi račun postaje organizator sustava
  owner = (await register('vlasnik@test.hr', 'Vlasnik Turnira')).token;
  ana = (await register('ana@test.hr', 'Ana Anić')).token;
  const l = await api('post', '/leagues', owner).send({ name: 'Ljetni turnir' });
  expect(l.status).toBe(201);
  leagueId = l.body.id;
});
afterAll(() => pool.end());

describe('stranica turnira', () => {
  let imageId = '';

  it('slika: provjerava se sadržaj, a poslužuje se bez prijave', async () => {
    const bad = await api('post', `/leagues/${leagueId}/images`, owner).set('Content-Type', 'image/png').send(FAKE);
    expect(bad.status).toBe(415);
    expect((await api('post', `/leagues/${leagueId}/images`, ana).set('Content-Type', 'image/png').send(PNG)).status).toBe(403);

    const up = await api('post', `/leagues/${leagueId}/images`, owner).set('Content-Type', 'application/octet-stream').send(PNG);
    expect(up.status).toBe(201);
    expect(up.body.mime_type).toBe('image/png');
    imageId = up.body.id;
    expect(up.body.url).toBe(`/api/images/${imageId}`);

    const img = await request(app).get(`/api/images/${imageId}`);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(img.body as Buffer, PNG)).toBe(0);
    expect((await request(app).get('/api/images/nije-uuid')).status).toBe(404);
  });

  it('opis, lokacija i naslovna slika; ostali ih vide, ali ne mijenjaju', async () => {
    const page = { pageMd: '# Dobrodošli\n\nPravila: [pravilnik](https://example.com/pravila)', locationName: 'SRC Mladost, Zagreb', coverImageId: imageId };
    expect((await api('put', `/leagues/${leagueId}/page`, ana).send(page)).status).toBe(403);
    const bad = await api('put', `/leagues/${leagueId}/page`, owner).send({ ...page, locationUrl: 'javascript:alert(1)' });
    expect(bad.status).toBe(400);

    const r = await api('put', `/leagues/${leagueId}/page`, owner).send({ ...page, locationUrl: 'https://maps.app.goo.gl/abc' });
    expect(r.status).toBe(200);
    expect(r.body.cover_image_id).toBe(imageId);

    const seen = await api('get', `/leagues/${leagueId}`, ana);
    expect(seen.body.page_md).toContain('Dobrodošli');
    expect(seen.body.location_name).toBe('SRC Mladost, Zagreb');
    // Popis turnira ne nosi cijeli opis.
    const list = await api('get', '/leagues', ana);
    expect(list.body.find((x: { id: string }) => x.id === leagueId).page_md).toBeUndefined();

    // Prazno polje briše vrijednost.
    const cleared = await api('put', `/leagues/${leagueId}/page`, owner).send({ ...page, locationName: '  ', coverImageId: null });
    expect(cleared.body.location_name).toBeNull();
  });

  it('naslovna slika mora biti s istog turnira', async () => {
    const other = (await api('post', '/leagues', ana).send({ name: 'Anin turnir' })).body.id;
    const img = (await api('post', `/leagues/${other}/images`, ana).set('Content-Type', 'image/png').send(PNG)).body.id;
    const r = await api('put', `/leagues/${leagueId}/page`, owner).send({ coverImageId: img });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('IMAGE_NOT_FOUND');
  });
});
