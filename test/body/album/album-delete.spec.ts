/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste */
// HIST-ET-026, critérios 5 e 10c: apagar some na hora (rota 95, sempre por `markDeleting`), o objeto e a linha saem pela fila `media.purge`;
// foto `pending` ou `deleting` nunca aparece; falha depois do INSERT deixa a foto `deleting` (e a fila a remove).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildMediaWorld, count, drainPurge, insertPhoto, link, photoRow, uploadMeal, type MediaWorld } from '../../media/support.js';
import { albumPhoto, athlete, compareAlbum, deleteAlbum, errOf, grant, listAlbum, sendAlbum } from './support.js';

let w: MediaWorld;
beforeAll(async () => { w = await buildMediaWorld('album_delete'); }, 120_000);
afterAll(async () => { await w?.close(); });

const ids = async (token: string) => ((await listAlbum(w, token)).body.items as any[]).map((i) => i.photoId);
const objectExists = async (key: string) => w.store.get(key).then(() => true, () => false);

describe('apagar (critério 5)', () => {
  it('2 ids: 202 { deleted: 2 }; na resposta seguinte somem da lista, do link e da comparação; depois da fila não há objeto nem linha', async () => {
    const p = await athlete(w);
    const [x, y, z] = [await albumPhoto(w, p, 'front', '2026-10-01'), await albumPhoto(w, p, 'front', '2026-10-08'), await albumPhoto(w, p, 'front', '2026-10-15')];
    const keys = await Promise.all([x, y].map(async (id) => (await photoRow(w, id))!.storage_key));
    const r = await deleteAlbum(w, p.token, [x, y]);
    expect([r.status, r.body]).toEqual([202, { deleted: 2 }]);
    expect(await ids(p.token)).toEqual([z]);
    for (const id of [x, y]) {
      expect((await link(w, p.token, id)).status).toBe(404);
      expect((await compareAlbum(w, p.token, id, z)).status).toBe(404);
      expect((await photoRow(w, id))!.status).toBe('deleting');
    }
    expect((await photoRow(w, z))!.status).toBe('active');
    // repetir antes da fila: as fotos já estão em apagamento e não somam
    expect((await deleteAlbum(w, p.token, [x, y])).body).toEqual({ deleted: 0 });
    for (const k of keys) expect(await objectExists(k)).toBe(true);
    await drainPurge(w);
    for (const [i, id] of [x, y].entries()) {
      expect(await photoRow(w, id)).toBeUndefined();
      expect(await objectExists(keys[i]!)).toBe(false);
    }
    expect(await objectExists((await photoRow(w, z))!.storage_key)).toBe(true);
  });

  it('sem ids apaga o álbum inteiro (fotos de refeição ficam); repetir devolve { deleted: 0 }', async () => {
    const p = await athlete(w, { consents: ['album', 'health_diary'] });
    await albumPhoto(w, p, 'front', '2026-10-01');
    await albumPhoto(w, p, 'back', '2026-10-01');
    const meal = await uploadMeal(w, p.token);
    expect((await deleteAlbum(w, p.token)).body).toEqual({ deleted: 2 });
    expect(await ids(p.token)).toEqual([]);
    expect((await deleteAlbum(w, p.token)).body).toEqual({ deleted: 0 });
    expect((await photoRow(w, meal))!.status).toBe('active');
    await drainPurge(w);
    expect(await count(w, `SELECT count(*) AS n FROM photos WHERE athlete_id = $1 AND purpose = 'album'`, [p.id])).toBe(0);
  });

  it('um id de refeição, de outro aluno ou inexistente: 404 e nenhuma foto é apagada', async () => {
    const p = await athlete(w, { consents: ['album', 'health_diary'] });
    const other = await athlete(w);
    const mine = await albumPhoto(w, p);
    const theirs = await albumPhoto(w, other);
    const meal = await uploadMeal(w, p.token);
    for (const bad of [meal, theirs, '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b']) {
      expect(errOf(await deleteAlbum(w, p.token, [mine, bad]))).toEqual([404, 'NOT_FOUND', undefined]);
    }
    for (const id of [mine, theirs, meal]) expect((await photoRow(w, id))!.status).toBe('active');
    expect((await deleteAlbum(w, p.token, ['ruim'])).status).toBe(400);
  });

  it('apagar funciona com (c) revogada', async () => {
    const p = await athlete(w);
    const x = await albumPhoto(w, p);
    await grant(w, p, 'album', 'revoked');
    expect((await deleteAlbum(w, p.token, [x])).body).toEqual({ deleted: 1 });
    expect((await photoRow(w, x))!.status).toBe('deleting');
    await drainPurge(w);
  });
});

describe('foto pela metade (critério 10c)', () => {
  it('foto de álbum pending ou deleting não aparece na lista, na comparação, no link nem no conteúdo', async () => {
    const p = await athlete(w);
    const ok = await albumPhoto(w, p);
    const pending = await insertPhoto(w, { status: 'pending', purpose: 'album', athleteId: p.id, withObject: true });
    const deleting = await insertPhoto(w, { status: 'deleting', purpose: 'album', athleteId: p.id, withObject: true });
    expect(await ids(p.token)).toEqual([ok]);
    for (const x of [pending.id, deleting.id]) {
      expect((await link(w, p.token, x)).status).toBe(404);
      expect((await compareAlbum(w, p.token, ok, x)).status).toBe(404);
    }
    // conteúdo (rota 90) com link assinado válido: 404 também
    const { signLink } = await import('../../../src/platform/http/signed-link.js');
    const exp = Math.floor(Date.now() / 1000) + 300;
    for (const x of [pending.id, deleting.id]) {
      const sig = signLink(process.env.PHOTO_LINK_SECRET!, 'photo', ['photo', x, p.t.tenantId, p.id], exp);
      const res = await fetch(`${(await import('../../support/app.js')).baseUrl(w.app)}/v1/photos/${x}/content?exp=${exp}&u=${p.t.tenantId}.${p.id}&sig=${sig}`);
      expect(res.status).toBe(404);
    }
  });

  it('falha do armazenamento depois do INSERT: 503 e a foto fica deleting (por markDeleting, com o trabalho media.purge); a fila a remove', async () => {
    const p = await athlete(w);
    const before = await count(w, `SELECT count(*) AS n FROM photos WHERE athlete_id = $1`, [p.id]);
    const put = w.store.put.bind(w.store);
    w.store.put = async () => { throw new Error('armazenamento fora do ar (teste)'); };
    let r;
    try {
      r = await sendAlbum(w, p.token);
    } finally {
      w.store.put = put;
    }
    expect([r.status, r.body.error.code]).toEqual([503, 'STORAGE_UNAVAILABLE']);
    const rows = (await w.admin.query(`SELECT id, status FROM photos WHERE athlete_id = $1`, [p.id])).rows;
    expect(rows.length).toBe(before + 1);
    expect(rows[0].status).toBe('deleting');
    expect(await count(w, `SELECT count(*) AS n FROM pgboss.job WHERE name = 'media.purge' AND data->>'objectId' = $1`, [rows[0].id])).toBe(1);
    expect(await ids(p.token)).toEqual([]);
    await drainPurge(w);
    expect(await count(w, `SELECT count(*) AS n FROM photos WHERE athlete_id = $1`, [p.id])).toBe(0);
  });
});
