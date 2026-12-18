// HIST-ET-023, critérios 6, 20 e 21: apagar foto passa sempre por PhotoService.markDeleting; a foto nunca fica órfã.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { openHealth } from '../support/health-text.js';
import { PhotoDeletingHooks, PhotoService } from '../../src/modules/media/index.js';
import { Db } from '../../src/platform/db/index.js';
import { api } from '../support/app.js';
import { grantConsent } from '../support/seed-full.js';
import { jpegWithMetadata } from './images.js';
import { buildMediaWorld, count, decide, drainPurge, freeUploads, link, mealOp, photoRow, syncBatch, upload, uploadMeal, type MediaWorld } from './support.js';

let w: MediaWorld;
let photos: PhotoService;
let db: Db;
beforeAll(async () => {
  w = await buildMediaWorld('photo_delete');
  photos = w.app.get(PhotoService);
  db = w.app.get(Db);
}, 120_000);
afterAll(async () => { await w?.close(); });
afterEach(() => { vi.restoreAllMocks(); });

const asA = <T>(fn: () => Promise<T>): Promise<T> => db.asTenant(w.A.tenantId, fn);

describe('apagar foto (critério 6)', () => {
  it('204; o link responde 404 na seguinte; a refeição fica sem foto; media.purge remove o objeto e a linha', async () => {
    const id = await uploadMeal(w);
    const mealId = randomUUID();
    const s = await syncBatch(w, [mealOp(mealId, { photoId: id })]);
    expect(s.body.results[0]).toMatchObject({ result: 'applied' });
    const key = (await photoRow(w, id))!.storage_key;
    expect(await w.store.exists(key)).toBe(true);
    const spy = vi.spyOn(photos, 'markDeleting');
    expect((await api(w.app, 'DELETE', `/v1/photos/${id}`, { token: w.A.tokens.athlete })).status).toBe(204);
    expect(spy).toHaveBeenCalledWith(id);
    expect((await link(w, w.A.tokens.athlete, id)).status).toBe(404);
    expect((await w.admin.query('SELECT photo_id FROM meals WHERE id = $1', [mealId])).rows[0].photo_id).toBeNull();
    expect((await photoRow(w, id))!.status).toBe('deleting');
    await drainPurge(w);
    expect(await w.store.exists(key)).toBe(false);
    expect(await photoRow(w, id)).toBeUndefined();
    expect((await api(w.app, 'DELETE', `/v1/photos/${id}`, { token: w.A.tokens.athlete })).status).toBe(404); // já apagada
  });

  it('foto de outro aluno ou de outra equipe: 404 e nada muda', async () => {
    const id = await uploadMeal(w);
    expect((await api(w.app, 'DELETE', `/v1/photos/${id}`, { token: w.B.tokens.athlete })).status).toBe(404);
    expect((await photoRow(w, id))!.status).toBe('active');
  });

  it('falha no delete do armazenamento: o trabalho lança (a fila repete) e a próxima tentativa termina; objeto já ausente não é erro', async () => {
    const id = await uploadMeal(w);
    const key = (await photoRow(w, id))!.storage_key;
    await asA(() => db.transaction(() => photos.markDeleting(id)));
    vi.spyOn(w.store, 'delete').mockRejectedValueOnce(new Error('armazenamento fora do ar'));
    await expect(asA(() => photos.purgeDeleting(id))).rejects.toThrow();
    expect((await photoRow(w, id))!.status).toBe('deleting');
    await asA(() => photos.purgeDeleting(id));
    expect([await w.store.exists(key), await photoRow(w, id)]).toEqual([false, undefined]);
    // objeto ausente
    const other = await uploadMeal(w);
    const k2 = (await photoRow(w, other))!.storage_key;
    await w.store.delete(k2);
    await asA(() => photos.purgeNow(other));
    expect(await photoRow(w, other)).toBeUndefined();
    await asA(() => photos.purgeNow(other)); // (e) repetir não falha
  });
});

describe('PhotoService fechado (critério 20)', () => {
  it('markDeleting fora de transação lança erro de programa', async () => {
    await expect(asA(() => photos.markDeleting(randomUUID()))).rejects.toThrow('PHOTO_MARK_DELETING_REQUIRES_TX');
  });

  it('o gancho roda antes de a foto virar deleting, e a linha some pelo media.purge', async () => {
    const id = await uploadMeal(w);
    const seen: string[] = [];
    w.app.get(PhotoDeletingHooks).register({
      deleteForPhoto: async (photoId) => {
        if (photoId !== id) return;
        const r = await db.client().$queryRaw<{ status: string }[]>`SELECT status FROM photos WHERE id = ${photoId}::uuid`;
        seen.push(r[0]!.status);
      },
    });
    await asA(() => db.transaction(() => photos.markDeleting(id)));
    expect(seen).toEqual(['active']);
    await drainPurge(w);
    expect(await photoRow(w, id)).toBeUndefined();
  });

  it('apagar refeição, trocar a foto na edição e revogar (f) com apagar chamam markDeleting', async () => {
    const spy = vi.spyOn(photos, 'markDeleting');
    const p1 = await uploadMeal(w);
    const p2 = await uploadMeal(w);
    const mealId = randomUUID();
    await syncBatch(w, [mealOp(mealId, { photoId: p1 })]);
    const edit = await syncBatch(w, [mealOp(mealId, { photoId: p2 }, { rev: 2 })]);
    expect(edit.body.results[0]).toMatchObject({ result: 'applied' });
    expect(spy).toHaveBeenCalledWith(p1); // trocar a foto
    const del = await syncBatch(w, [mealOp(mealId, null, { rev: 3, deleted: true })]);
    expect(del.body.results[0]).toMatchObject({ result: 'applied' });
    expect(spy).toHaveBeenCalledWith(p2); // apagar a refeição
    const p3 = await uploadMeal(w);
    spy.mockClear();
    expect((await decide(w, w.A.tokens.athlete, 'health_diary', 'revoked', { eraseData: true })).status).toBe(200);
    expect(spy).toHaveBeenCalledWith(p3); // revogar com apagar
    await grantConsent(w.admin, w.A.tenantId, w.A.athleteId, 'health_diary');
  });
});

describe('foto nunca fica órfã (critério 21)', () => {
  it('(b) put falha: 503 STORAGE_UNAVAILABLE, nenhuma linha active nova, a linha fica deleting', async () => {
    const before = await count(w, `SELECT count(*) AS n FROM photos WHERE athlete_id = $1 AND status = 'active'`, [w.A.athleteId]);
    vi.spyOn(w.store, 'put').mockRejectedValueOnce(new Error('armazenamento fora do ar'));
    freeUploads(w);
    const r = await upload(w, w.A.tokens.athlete, await jpegWithMetadata());
    expect([r.status, r.body?.error?.code]).toEqual([503, 'STORAGE_UNAVAILABLE']);
    expect(await count(w, `SELECT count(*) AS n FROM photos WHERE athlete_id = $1 AND status = 'active'`, [w.A.athleteId])).toBe(before);
    expect(await count(w, `SELECT count(*) AS n FROM photos WHERE athlete_id = $1 AND status = 'pending'`, [w.A.athleteId])).toBe(0);
    await drainPurge(w);
  });

  it('(c) (f) revogada com apagar entre as etapas 1 e 3: CONSENT_REQUIRED, a foto vai para deleting e some do armazenamento', async () => {
    const realPut = w.store.put.bind(w.store);
    let key = '';
    vi.spyOn(w.store, 'put').mockImplementationOnce(async (k, bytes, o) => {
      key = k;
      expect((await decide(w, w.A.tokens.athlete, 'health_diary', 'revoked', { eraseData: true })).status).toBe(200);
      return realPut(k, bytes, o);
    });
    freeUploads(w);
    const r = await upload(w, w.A.tokens.athlete, await jpegWithMetadata());
    expect([r.status, r.body?.error?.code]).toEqual([403, 'CONSENT_REQUIRED']);
    const row = (await w.admin.query('SELECT status FROM photos WHERE storage_key = $1', [key])).rows[0];
    expect(row?.status).toBe('deleting');
    await drainPurge(w);
    expect(await w.store.exists(key)).toBe(false);
    expect(await count(w, 'SELECT count(*) AS n FROM photos WHERE storage_key = $1', [key])).toBe(0);
    await grantConsent(w.admin, w.A.tenantId, w.A.athleteId, 'health_diary');
  });

  it('(f) aluno em erasing entre as etapas 1 e 3: a foto não vira active, vai para deleting e a rota responde 404', async () => {
    const realPut = w.store.put.bind(w.store);
    let key = '';
    vi.spyOn(w.store, 'put').mockImplementationOnce(async (k, bytes, o) => {
      key = k;
      await w.admin.query(`UPDATE users SET status = 'erasing' WHERE id = $1`, [w.A.athleteId]);
      return realPut(k, bytes, o);
    });
    freeUploads(w);
    try {
      const r = await upload(w, w.A.tokens.athlete, await jpegWithMetadata());
      expect([r.status, r.body?.error?.code]).toEqual([404, 'NOT_FOUND']);
    } finally {
      await w.admin.query(`UPDATE users SET status = 'active' WHERE id = $1`, [w.A.athleteId]);
    }
    expect((await w.admin.query('SELECT status FROM photos WHERE storage_key = $1', [key])).rows[0]?.status).toBe('deleting');
    await drainPurge(w);
    expect(await w.store.exists(key)).toBe(false);
  });

  it('(g) operação meal com foto já deleting, de outro aluno, de álbum ou pending: applied com photoDropped e refeição sem foto', async () => {
    const deleting = await uploadMeal(w);
    expect((await api(w.app, 'DELETE', `/v1/photos/${deleting}`, { token: w.A.tokens.athlete })).status).toBe(204);
    const ofB = await uploadMeal(w, w.B.tokens.athlete);
    const { insertPhoto } = await import('./support.js');
    const album = (await insertPhoto(w, { status: 'active', purpose: 'album' })).id;
    const pending = (await insertPhoto(w, { status: 'pending' })).id;
    for (const photoId of [deleting, ofB, album, pending, randomUUID()]) {
      const mealId = randomUUID();
      const r = await syncBatch(w, [mealOp(mealId, { photoId, description: 'Sopa de legumes' })]);
      expect(r.body.results[0], photoId).toMatchObject({ result: 'applied', serverRev: 1, photoDropped: true });
      const m = (await w.admin.query('SELECT photo_id, tenant_id, description_enc FROM meals WHERE id = $1', [mealId])).rows[0];
      expect([m.photo_id, openHealth('meals', m.tenant_id, mealId, m.description_enc)]).toEqual([null, 'Sopa de legumes']);
    }
    await drainPurge(w);
  });
});
