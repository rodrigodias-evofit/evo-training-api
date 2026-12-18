/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste */
// HIST-ET-026, critério 10b (L-41): com (c) concedida no texto vigente e um texto novo de `album` publicado, a concessão antiga vale como não concedida
// até o novo aceite. Vale para guardar (88), ler (93), comparar (94), o link já emitido e o treinador. Apagar (95) continua.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api } from '../../support/app.js';
import { buildMediaWorld, decide, link, openUrl, type MediaWorld } from '../../media/support.js';
import { albumPhoto, athlete, compareAlbum, deleteAlbum, errOf, listAlbum, sendAlbum } from './support.js';

let w: MediaWorld;
beforeAll(async () => { w = await buildMediaWorld('album_stale'); }, 120_000);
afterAll(async () => { await w?.close(); });

const publish = (kind: string, version: number) =>
  w.admin.query(`INSERT INTO consent_texts (kind, version, body_pt, body_sha256) VALUES ($1, $2, $3, sha256(convert_to($3, 'UTF8')))`, [kind, version, `Texto novo de ${kind} ${version}`]);
const pack = async (token: string) => (await api<any>(w.app, 'GET', '/v1/athletes/me/offline-pack', { token })).body?.consents;

describe('texto de autorização antigo (critério 10b)', () => {
  it('texto 3 de album publicado: 88, 93 e 94 do aluno, link já emitido e 93 do treinador recusam; 95 apaga; pacote stale; novo aceite reabre', async () => {
    const p = await athlete(w, { consents: ['album', 'album_coach'] });
    const [x, y, z] = [await albumPhoto(w, p, 'front', '2026-10-01'), await albumPhoto(w, p, 'front', '2026-10-08'), await albumPhoto(w, p, 'front', '2026-10-15')];
    const ownUrl = (await link(w, p.token, x)).body.url as string;
    const coachUrl = (await link(w, w.A.tokens.coach, x)).body.url as string;
    expect((await openUrl(w, ownUrl)).status).toBe(200);

    await publish('album', 3);

    expect(errOf(await sendAlbum(w, p.token))).toEqual([403, 'CONSENT_REQUIRED', ['album']]);
    expect(errOf(await listAlbum(w, p.token))).toEqual([403, 'CONSENT_REQUIRED', ['album']]);
    expect(errOf(await compareAlbum(w, p.token, x, y))).toEqual([403, 'CONSENT_REQUIRED', ['album']]);
    expect(errOf(await openUrl(w, ownUrl))).toEqual([403, 'CONSENT_REQUIRED', ['album']]);
    expect(errOf(await openUrl(w, coachUrl))).toEqual([403, 'CONSENT_REQUIRED', ['album']]);
    expect(errOf(await listAlbum(w, w.A.tokens.coach, p.id))).toEqual([403, 'CONSENT_REQUIRED', ['album']]);
    expect((await pack(p.token))?.album).toBe('stale');

    // apagar continua permitido
    expect((await deleteAlbum(w, p.token, [z])).body).toEqual({ deleted: 1 });

    // novo aceite, no texto 3
    expect((await decide(w, p.token, 'album', 'granted', { textVersion: 3 })).status).toBe(200);
    expect((await pack(p.token))?.album).toBe('granted');
    expect((await listAlbum(w, p.token)).body.items.map((i: any) => i.photoId)).toEqual([y, x]);
    expect((await compareAlbum(w, p.token, x, y)).status).toBe(200);
    expect((await openUrl(w, ownUrl)).status).toBe(200);
    expect((await listAlbum(w, w.A.tokens.coach, p.id)).status).toBe(200);
    expect((await sendAlbum(w, p.token)).status).toBe(201);
  });

  it('texto 3 de album_coach publicado: o treinador recebe CONSENT_REQUIRED na 93 e no link; o aluno continua lendo', async () => {
    const p = await athlete(w, { consents: ['album', 'album_coach'] });
    const x = await albumPhoto(w, p);
    expect((await listAlbum(w, w.A.tokens.coach, p.id)).status).toBe(200);
    await publish('album_coach', 3);
    expect(errOf(await listAlbum(w, w.A.tokens.coach, p.id))).toEqual([403, 'CONSENT_REQUIRED', ['album_coach']]);
    expect(errOf(await link(w, w.A.tokens.coach, x))).toEqual([403, 'CONSENT_REQUIRED', ['album_coach']]);
    expect((await listAlbum(w, p.token)).status).toBe(200);
  });
});
