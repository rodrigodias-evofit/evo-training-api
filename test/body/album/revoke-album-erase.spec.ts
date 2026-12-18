// HIST-ET-026, critério 6: revogar (c) pela rota 39 com `eraseData: true` põe todas as fotos de álbum do aluno em `deleting` na mesma transação
// (pelo mesmo caminho da rota 95) e a fila as remove; foto de refeição não muda. Com `eraseData: false` as fotos ficam, sem uso.
// Revogar (d) `album_coach`, com ou sem apagar, não apaga nada.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildMediaWorld, count, decide, drainPurge, insertPhoto, link, photoRow, uploadMeal, type MediaWorld } from '../../media/support.js';
import { albumPhoto, athlete, compareAlbum, errOf, listAlbum, sendAlbum } from './support.js';

let w: MediaWorld;
beforeAll(async () => { w = await buildMediaWorld('album_revoke'); }, 120_000);
afterAll(async () => { await w?.close(); });

const objectExists = async (key: string) => w.store.get(key).then(() => true, () => false);

describe('revogar (c) com apagar (critério 6)', () => {
  it('eraseData true: fotos de álbum (ativas e pendentes) ficam deleting na hora e somem do armazenamento depois da fila; refeição não muda', async () => {
    const p = await athlete(w, { consents: ['album', 'health_diary'] });
    const [x, y] = [await albumPhoto(w, p, 'front', '2026-10-01'), await albumPhoto(w, p, 'side', '2026-10-02')];
    const pending = await insertPhoto(w, { status: 'pending', purpose: 'album', athleteId: p.id, withObject: true });
    const meal = await uploadMeal(w, p.token);
    const keys = [(await photoRow(w, x))!.storage_key, (await photoRow(w, y))!.storage_key, pending.key];
    const r = await decide(w, p.token, 'album', 'revoked', { eraseData: true });
    expect([r.status, r.body.state]).toEqual([200, 'revoked']);
    for (const id of [x, y, pending.id]) expect((await photoRow(w, id))!.status).toBe('deleting');
    expect((await photoRow(w, meal))!.status).toBe('active');
    await drainPurge(w);
    expect(await count(w, `SELECT count(*) AS n FROM photos WHERE athlete_id = $1 AND purpose = 'album'`, [p.id])).toBe(0);
    for (const k of keys) expect(await objectExists(k)).toBe(false);
    expect((await photoRow(w, meal))!.status).toBe('active');
  });

  it('eraseData false: as fotos ficam guardadas, nenhuma rota as devolve e a escrita nova é recusada', async () => {
    const p = await athlete(w, { consents: ['album', 'album_coach'] });
    const [x, y] = [await albumPhoto(w, p, 'front', '2026-10-01'), await albumPhoto(w, p, 'front', '2026-10-09')];
    expect((await decide(w, p.token, 'album', 'revoked', { eraseData: false })).status).toBe(200);
    for (const id of [x, y]) expect((await photoRow(w, id))!.status).toBe('active');
    expect(errOf(await listAlbum(w, p.token))).toEqual([403, 'CONSENT_REQUIRED', ['album']]);
    expect(errOf(await listAlbum(w, w.A.tokens.coach, p.id))).toEqual([403, 'CONSENT_REQUIRED', ['album']]);
    expect(errOf(await compareAlbum(w, p.token, x, y))).toEqual([403, 'CONSENT_REQUIRED', ['album']]);
    expect(errOf(await link(w, p.token, x))).toEqual([403, 'CONSENT_REQUIRED', ['album']]);
    expect(errOf(await link(w, w.A.tokens.coach, x))).toEqual([403, 'CONSENT_REQUIRED', ['album']]);
    expect(errOf(await sendAlbum(w, p.token))).toEqual([403, 'CONSENT_REQUIRED', ['album']]);
    expect(await count(w, `SELECT count(*) AS n FROM photos WHERE athlete_id = $1`, [p.id])).toBe(2);
  });

  it('revogar (d) album_coach, com eraseData true ou sem ele, não apaga nada; o treinador perde o acesso na próxima chamada', async () => {
    const p = await athlete(w, { consents: ['album', 'album_coach'] });
    const x = await albumPhoto(w, p);
    expect((await listAlbum(w, w.A.tokens.coach, p.id)).status).toBe(200);
    const withErase = await decide(w, p.token, 'album_coach', 'revoked', { eraseData: true });
    expect([withErase.status, withErase.body.error.code]).toEqual([422, 'VALIDATION_FAILED']); // L-12: eraseData só vale para album e health_diary
    expect((await decide(w, p.token, 'album_coach', 'revoked')).status).toBe(200);
    expect((await photoRow(w, x))!.status).toBe('active');
    expect(errOf(await listAlbum(w, w.A.tokens.coach, p.id))).toEqual([403, 'CONSENT_REQUIRED', ['album_coach']]);
    expect((await listAlbum(w, p.token)).status).toBe(200);
  });
});
