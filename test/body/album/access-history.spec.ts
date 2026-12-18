// HIST-ET-026, critério 3: cada abertura do treinador (link 89, conteúdo 90) e cada leitura da lista (93) grava `access.photo_view` com
// `purpose: 'album'`, o aluno como sujeito e o treinador como ator. O aluno abrindo a própria foto não grava. Tentativa negada não grava.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildMediaWorld, link, openUrl, type MediaWorld } from '../../media/support.js';
import { albumPhoto, athlete, coach, listAlbum, photoViews } from './support.js';

let w: MediaWorld;
beforeAll(async () => { w = await buildMediaWorld('album_access'); }, 120_000);
afterAll(async () => { await w?.close(); });

describe('histórico de acesso da foto de álbum (critério 3)', () => {
  it('treinador com (c) e (d): link, conteúdo e lista gravam uma linha cada, com purpose album, sujeito o aluno e ator o treinador', async () => {
    const p = await athlete(w, { consents: ['album', 'album_coach'] });
    const id = await albumPhoto(w, p);
    const l = await link(w, w.A.tokens.coach, id);
    expect(l.status).toBe(200);
    expect(await photoViews(w, p.id)).toEqual([{ actor_user_id: w.A.coachId, subject_user_id: p.id, meta: { purpose: 'album' } }]);
    const img = await openUrl(w, l.body.url);
    expect([img.status, img.headers.get('content-type')]).toEqual([200, 'image/jpeg']);
    expect(await photoViews(w, p.id)).toHaveLength(2);
    expect((await listAlbum(w, w.A.tokens.coach, p.id)).status).toBe(200);
    const rows = await photoViews(w, p.id);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.actor_user_id === w.A.coachId && r.subject_user_id === p.id && r.meta.purpose === 'album')).toBe(true);
    // nada além da finalidade na meta: nem id de foto, nem chave
    expect(JSON.stringify(rows)).not.toContain(id);
  });

  it('o aluno abrindo a própria foto (link, conteúdo e lista) não grava', async () => {
    const p = await athlete(w);
    const id = await albumPhoto(w, p);
    const l = await link(w, p.token, id);
    expect((await openUrl(w, l.body.url)).status).toBe(200);
    expect((await listAlbum(w, p.token)).status).toBe(200);
    expect(await photoViews(w, p.id)).toEqual([]);
  });

  it('tentativa negada (sem (d), administrador, treinador sem vínculo, outra equipe) não grava access.photo_view', async () => {
    const p = await athlete(w, { consents: ['album'] });
    const id = await albumPhoto(w, p);
    const stranger = await coach(w);
    expect((await link(w, w.A.tokens.coach, id)).status).toBe(403);
    expect((await listAlbum(w, w.A.tokens.coach, p.id)).status).toBe(403);
    expect((await link(w, w.A.tokens.admin, id)).status).toBe(403);
    expect((await listAlbum(w, w.A.tokens.admin, p.id)).status).toBe(403);
    expect((await link(w, stranger.token, id)).status).toBe(404);
    expect((await listAlbum(w, stranger.token, p.id)).status).toBe(404);
    expect((await link(w, w.B.tokens.coach, id)).status).toBe(404);
    expect(await photoViews(w, p.id)).toEqual([]);
  });
});
