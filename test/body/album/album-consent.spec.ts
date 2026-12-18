/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste */
// HIST-ET-026, critérios 1, 2 e 11: guardar exige (c) `album`; leitura do aluno e do treinador (c)+(d); isolamento entre equipes.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { signLink } from '../../../src/platform/http/signed-link.js';
import { api } from '../../support/app.js';
import { gradientJpeg } from '../../support/fake-image.js';
import { buildMediaWorld, count, decide, freeUploads, link, openUrl, upload, type MediaWorld } from '../../media/support.js';
import { albumPhoto, athlete, coach, compareAlbum, deleteAlbum, errOf, grant, listAlbum, sendAlbum, storedFiles } from './support.js';

let w: MediaWorld;
beforeAll(async () => { w = await buildMediaWorld('album_consent'); }, 120_000);
afterAll(async () => { await w?.close(); });

const photosOf = (id: string) => count(w, 'SELECT count(*) AS n FROM photos WHERE athlete_id = $1', [id]);
const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe('guardar exige (c) album (critério 1)', () => {
  it('sem (c) (nunca decidiu, recusou, revogou): 403 CONSENT_REQUIRED com album; nenhuma linha em photos e nenhum objeto no armazenamento', async () => {
    const never = await athlete(w, { consents: [] });
    const declined = await athlete(w, { consents: [] });
    await grant(w, declined, 'album', 'declined');
    const revoked = await athlete(w);
    await grant(w, revoked, 'album', 'revoked');
    const before = (await storedFiles(w.storageDir)).length;
    for (const p of [never, declined, revoked]) {
      expect(errOf(await sendAlbum(w, p.token))).toEqual([403, 'CONSENT_REQUIRED', ['album']]);
      expect(await photosOf(p.id)).toBe(0);
    }
    expect((await storedFiles(w.storageDir)).length).toBe(before);
  });

  it('com (c): 201 com angle e takenOn; a linha tem purpose album, angle e taken_on; o objeto está cifrado (sem FFD8FF)', async () => {
    const p = await athlete(w);
    const r = await sendAlbum(w, p.token, { angle: 'side', takenOn: '2026-11-10' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ purpose: 'album', angle: 'side', takenOn: '2026-11-10' });
    const row = (await w.admin.query('SELECT purpose, angle, taken_on::text AS taken_on, status, storage_key FROM photos WHERE id = $1', [r.body.id])).rows[0];
    expect(row).toMatchObject({ purpose: 'album', angle: 'side', taken_on: '2026-11-10', status: 'active' });
    const obj = await w.store.get(row.storage_key);
    expect(obj.length).toBeGreaterThan(100);
    expect(obj.includes(Buffer.from([0xff, 0xd8, 0xff]))).toBe(false);
  });

  it('sem angle, angle inválido, sem takenOn, data impossível, futura ou antes de 2000: 422 e nada gravado', async () => {
    const p = await athlete(w);
    const cases: Array<Record<string, string>> = [
      { angle: '' }, { angle: 'top' }, { takenOn: '' }, { takenOn: '2026-02-30' }, { takenOn: plusDays(3) }, { takenOn: '1999-12-31' },
    ];
    for (const c of cases) {
      const fields = { purpose: 'album', angle: 'front', takenOn: '2026-11-04', ...c };
      for (const k of Object.keys(fields)) if (fields[k as keyof typeof fields] === '') delete fields[k as keyof typeof fields];
      freeUploads(w);
      const r = await upload(w, p.token, await gradientJpeg(), fields);
      expect([r.status, r.body?.error?.code], JSON.stringify(c)).toEqual([422, 'VALIDATION_FAILED']);
    }
    expect(await photosOf(p.id)).toBe(0);
    // amanhã (UTC) ainda vale: o aparelho pode estar num fuso à frente
    expect((await sendAlbum(w, p.token, { takenOn: plusDays(1) })).status).toBe(201);
  });

  it('o banco recusa foto de álbum sem angle ou sem taken_on (CHECK, segunda barreira)', async () => {
    const p = await athlete(w);
    const ins = (angle: string | null, takenOn: string | null) => w.admin.query(
      `INSERT INTO photos (tenant_id, athlete_id, purpose, angle, taken_on, storage_key, bytes, width, height, sha256, dek_wrapped, nonce, key_version, status)
       VALUES ($1, $2, 'album', $3, $4, 'x', 1, 1, 1, $5, $5, $5, 1, 'active')`, [p.t.tenantId, p.id, angle, takenOn, Buffer.alloc(12, 1)]);
    await expect(ins(null, '2026-11-04')).rejects.toMatchObject({ code: '23514' });
    await expect(ins('front', null)).rejects.toMatchObject({ code: '23514' });
  });
});

describe('leitura (critério 2)', () => {
  it('aluno com (c) lê a rota 93 (só metadados, nunca link nem chave); com (c) revogada: CONSENT_REQUIRED', async () => {
    const p = await athlete(w);
    const id = await albumPhoto(w, p, 'back', '2026-11-08');
    const r = await listAlbum(w, p.token);
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(1);
    expect(Object.keys(r.body.items[0]).sort()).toEqual(['angle', 'createdAt', 'height', 'photoId', 'takenOn', 'width']);
    expect(r.body.items[0]).toMatchObject({ photoId: id, angle: 'back', takenOn: '2026-11-08' });
    expect(r.text).not.toMatch(/storage|content\?|sig=/);
    expect((await decide(w, p.token, 'album', 'revoked')).status).toBe(200);
    expect(errOf(await listAlbum(w, p.token))).toEqual([403, 'CONSENT_REQUIRED', ['album']]);
    expect(errOf(await listAlbum(w, p.token, p.id))).toEqual([403, 'CONSENT_REQUIRED', ['album']]);
  });

  it('paginação: takenOn e createdAt decrescentes, limit e nextCursor sem repetição nem falta; limit acima de 100: 400', async () => {
    const p = await athlete(w);
    const made: string[] = [];
    for (const d of ['2026-10-01', '2026-10-20', '2026-10-05', '2026-10-20', '2026-09-30']) made.push(await albumPhoto(w, p, 'front', d));
    const expected = [made[3], made[1], made[2], made[0], made[4]];
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const r = await listAlbum(w, p.token, 'me', `?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      expect(r.status).toBe(200);
      expect(r.body.items.length).toBeLessThanOrEqual(2);
      seen.push(...r.body.items.map((i: any) => i.photoId));
      cursor = r.body.nextCursor;
    } while (cursor);
    expect(seen).toEqual(expected);
    expect((await listAlbum(w, p.token, 'me', '?limit=101')).status).toBe(400);
  });

  it('treinador vinculado: (c)+(d) lê; só (c) pede album_coach; só (d) pede album; (a) e (f) não bastam', async () => {
    const p = await athlete(w, { consents: ['health', 'health_diary'] });
    const read = () => listAlbum(w, w.A.tokens.coach, p.id);
    expect(errOf(await read())).toEqual([403, 'CONSENT_REQUIRED', ['album', 'album_coach']]);
    await grant(w, p, 'album');
    const id = await albumPhoto(w, p);
    expect(errOf(await read())).toEqual([403, 'CONSENT_REQUIRED', ['album_coach']]);
    await grant(w, p, 'album_coach');
    const ok = await read();
    expect([ok.status, ok.body.items.map((i: any) => i.photoId)]).toEqual([200, [id]]);
    await grant(w, p, 'album', 'revoked');
    expect(errOf(await read())).toEqual([403, 'CONSENT_REQUIRED', ['album']]);
  });

  it('treinador sem vínculo, com vínculo encerrado ou de outra equipe: 404; administrador: 403', async () => {
    const p = await athlete(w, { consents: ['album', 'album_coach'] });
    const stranger = await coach(w);
    expect(errOf(await listAlbum(w, stranger.token, p.id))).toEqual([404, 'NOT_FOUND', undefined]);
    expect((await listAlbum(w, w.A.ids.adminCoachToken!, p.id)).status).toBe(404);
    expect((await listAlbum(w, w.B.tokens.coach, p.id)).status).toBe(404);
    expect((await listAlbum(w, w.A.tokens.admin, p.id)).status).toBe(403);
    expect((await listAlbum(w, w.A.tokens.coach, 'me')).status).toBe(404);
    await w.admin.query('UPDATE athlete_links SET ended_at = now() WHERE athlete_id = $1', [p.id]);
    expect((await listAlbum(w, w.A.tokens.coach, p.id)).status).toBe(404);
  });

  it('revogar (c) ou (d) vale na próxima chamada, também para o link já emitido', async () => {
    const p = await athlete(w, { consents: ['album', 'album_coach'] });
    const id = await albumPhoto(w, p);
    const coachLink = (await link(w, w.A.tokens.coach, id)).body.url as string;
    const ownLink = (await link(w, p.token, id)).body.url as string;
    expect((await openUrl(w, coachLink)).status).toBe(200);
    expect((await openUrl(w, ownLink)).status).toBe(200);
    expect((await decide(w, p.token, 'album_coach', 'revoked')).status).toBe(200);
    expect(errOf(await openUrl(w, coachLink))).toEqual([403, 'CONSENT_REQUIRED', ['album_coach']]);
    expect(errOf(await listAlbum(w, w.A.tokens.coach, p.id))).toEqual([403, 'CONSENT_REQUIRED', ['album_coach']]);
    expect((await openUrl(w, ownLink)).status).toBe(200); // (d) não muda o acesso do próprio aluno
    expect((await decide(w, p.token, 'album', 'revoked')).status).toBe(200);
    expect(errOf(await openUrl(w, ownLink))).toEqual([403, 'CONSENT_REQUIRED', ['album']]);
    expect(errOf(await link(w, p.token, id))).toEqual([403, 'CONSENT_REQUIRED', ['album']]);
  });
});

describe('isolamento (critério 11)', () => {
  it('foto de álbum da equipe A: usuário da B recebe 404 nas rotas 89, 90, 93, 94 e 95 e vê 0 linhas de photos', async () => {
    const p = await athlete(w, { consents: ['album', 'album_coach'] });
    const [x, y] = [await albumPhoto(w, p, 'front', '2026-11-04'), await albumPhoto(w, p, 'front', '2026-11-11')];
    const bAthlete = await athlete(w, { t: w.B, consents: ['album', 'album_coach'] });
    expect((await link(w, w.B.tokens.coach, x)).status).toBe(404);
    expect((await link(w, bAthlete.token, x)).status).toBe(404);
    const exp = Math.floor(Date.now() / 1000) + 300;
    const sig = signLink(process.env.PHOTO_LINK_SECRET!, 'photo', ['photo', x, w.B.tenantId, w.B.coachId], exp);
    expect((await openUrl(w, `/v1/photos/${x}/content?exp=${exp}&u=${w.B.tenantId}.${w.B.coachId}&sig=${sig}`)).status).toBe(404);
    expect((await listAlbum(w, w.B.tokens.coach, p.id)).status).toBe(404);
    expect((await compareAlbum(w, bAthlete.token, x, y)).status).toBe(404);
    expect((await deleteAlbum(w, bAthlete.token, [x])).status).toBe(404);
    expect((await api<any>(w.app, 'DELETE', `/v1/photos/${x}`, { token: bAthlete.token })).status).toBe(404);
    expect(await count(w, `SELECT count(*) AS n FROM photos WHERE id IN ($1, $2) AND status = 'active'`, [x, y])).toBe(2);
    // papel app com a equipe B: a RLS esconde as linhas da A
    const c = new pg.Client({ connectionString: w.td.appUrl });
    await c.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [w.B.tenantId]);
      expect(Number((await c.query('SELECT count(*) AS n FROM photos WHERE id IN ($1, $2)', [x, y])).rows[0].n)).toBe(0);
      await c.query('ROLLBACK');
    } finally {
      await c.end();
    }
  });
});
