import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { migrate } from '../src/migrate.js';
import { pool } from '../src/db.js';
import { outbox } from '../src/lib/mail.js';
import { peekCaptchaAnswer } from '../src/lib/captcha.js';

/** Zvonce: obavijesti u aplikaciji uz push. */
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

/**
 * Poslužitelj obavijest sprema tek nakon odgovora (da ga ne usporava), pa odmah poslije zahtjeva
 * možda još nije u bazi. Čeka dok najnovija ne bude očekivane vrste i vraća cijeli popis.
 */
const bellWith = (token: string, kind: string) => vi.waitFor(async () => {
  const r = await api('get', '/notifications', token);
  expect(r.status).toBe(200);
  expect(r.body.items[0]?.kind).toBe(kind);
  return r.body;
}, { timeout: 5000, interval: 25 });

let owner = '', ivo = '';
let leagueId = '';

beforeAll(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate();
  await register('org@test.hr', 'Organizator');   // prvi račun postaje organizator sustava
  owner = (await register('vlasnik@test.hr', 'Vlasnik Turnira')).token;
  ivo = (await register('ivo@test.hr', 'Ivo Ivić')).token;
  const l = await api('post', '/leagues', owner).send({ name: 'Ljetni turnir' });
  expect(l.status).toBe(201);
  leagueId = l.body.id;
});
afterAll(() => pool.end());

describe('zvonce', () => {
  it('prijava ekipe stiže voditelju turnira, a odluka prijavitelju', async () => {
    const a = await api('post', '/applications', ivo).send({ leagueId, teamName: 'Ivini Orlovi' });
    expect(a.status).toBe(201);
    const n = await bellWith(owner, 'application');
    expect(n.unread).toBe(1);
    expect(n.items[0]).toMatchObject({ link: `/lige/${leagueId}`, read: false });
    expect((await api('get', '/notifications?count=1', owner)).body).toEqual({ unread: 1 });

    expect((await api('post', `/applications/${a.body.id}/approve`, owner).send({})).status).toBe(200);
    const mine = await bellWith(ivo, 'application_decision');
    expect(mine.items[0]).toMatchObject({ title: 'Prijava je prihvaćena' });
  });

  it('označavanje pročitanim: pojedinačno ili sve, i samo vlastite', async () => {
    const id = (await api('get', '/notifications', owner)).body.items[0].id;
    // Tuđa obavijest se ne može označiti.
    expect((await api('post', '/notifications/read', ivo).send({ ids: [id] })).status).toBe(200);
    expect((await api('get', '/notifications', owner)).body.unread).toBe(1);
    const r = await api('post', '/notifications/read', owner).send({ ids: [id] });
    expect(r.body.unread).toBe(0);
    expect((await api('post', '/notifications/read', ivo).send({})).body.unread).toBe(0);
  });
});
