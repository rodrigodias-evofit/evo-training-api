/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-027, critério 11: o aluno vê quem abriu os dados de saúde e as fotos dele, sem dado de outro aluno nem de outra equipe.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { albumPhoto } from '../body/album/support.js';
import { link, openUrl, uploadMeal } from '../media/support.js';
import { api } from '../support/app.js';
import { buildPrivacyWorld, person, type PrivacyWorld } from './support.js';

let w: PrivacyWorld;
let me: Awaited<ReturnType<typeof person>>;
let mate: Awaited<ReturnType<typeof person>>;
let mealPhoto: string;
let albumId: string;
const history = (token: string, q = '') => api<any>(w.app, 'GET', `/v1/me/access-history${q}`, { token });

beforeAll(async () => {
  w = await buildPrivacyWorld('privhist');
  const consents = ['health', 'health_diary', 'album', 'album_coach'];
  me = await person(w, { consents });
  mate = await person(w, { consents });
  mealPhoto = await uploadMeal(w, me.token);
  albumId = await albumPhoto(w, me);
  const coach = w.A.tokens.coach;
  // O treinador vinculado lê a saúde (rota 84), abre a foto de refeição e a de álbum; também lê a saúde do colega.
  expect((await api(w.app, 'GET', `/v1/athletes/${me.id}/meals`, { token: coach })).status).toBe(200);
  for (const id of [mealPhoto, albumId]) {
    const l = await link(w, coach, id);
    expect(l.status).toBe(200);
    expect((await openUrl(w, l.body.url)).status).toBe(200);
  }
  expect((await api(w.app, 'GET', `/v1/athletes/${mate.id}/meals`, { token: coach })).status).toBe(200);
  // O próprio aluno abrindo a foto não entra no histórico.
  await link(w, me.token, mealPhoto);
}, 120_000);
afterAll(async () => { await w?.close(); });

describe('histórico de acessos (critério 11)', () => {
  it('mostra nome e papel do treinador, com os escopos health, photo e album, do mais novo para o mais antigo, sem meta nem id interno', async () => {
    const r = await history(me.token);
    expect(r.status).toBe(200);
    const items = r.body.items as any[];
    expect(items.length).toBeGreaterThanOrEqual(3);
    for (const i of items) {
      expect(Object.keys(i).sort()).toEqual(['action', 'actorName', 'actorRole', 'at', 'id', 'scope']);
      expect(i).toMatchObject({ actorName: 'coach a', actorRole: 'coach' });
    }
    expect(new Set(items.map((i) => i.scope))).toEqual(new Set(['health', 'photo', 'album']));
    const ats = items.map((i) => i.at as string);
    expect([...ats].sort().reverse()).toEqual(ats);
    expect(r.text).not.toContain(mealPhoto);
    expect(r.text).not.toContain(albumId);
    expect(r.text).not.toContain('meta');
    expect(r.text).not.toContain(me.id);
  });

  it('o cursor percorre sem repetir nem pular', async () => {
    const all = (await history(me.token)).body.items.map((i: any) => i.id);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const r: any = await history(me.token, `?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      expect(r.status).toBe(200);
      seen.push(...r.body.items.map((i: any) => i.id));
      cursor = r.body.nextCursor;
    } while (cursor);
    expect(seen).toEqual(all);
    expect((await history(me.token, '?cursor=lixo')).status).toBe(400);
  });

  it('o aluno A não vê acessos do aluno B; usuário de outra equipe vê 0 linhas; sem autenticação 401; treinador 403', async () => {
    const mine = new Set((await history(me.token)).body.items.map((i: any) => i.id));
    const theirs = (await history(mate.token)).body.items as any[];
    expect(theirs.length).toBeGreaterThanOrEqual(1);
    expect(theirs.every((i) => !mine.has(i.id))).toBe(true);
    const b = await person(w, { t: w.B });
    expect((await history(b.token)).body).toEqual({ items: [], nextCursor: null });
    expect((await history(w.B.tokens.athlete)).body.items).toEqual([]);
    expect((await api(w.app, 'GET', '/v1/me/access-history')).status).toBe(401);
    expect((await history(w.A.tokens.coach)).status).toBe(403);
  });

  it('ator apagado aparece como "Usuário apagado"', async () => {
    const coach2 = await person(w, { role: 'coach', name: 'Treinador Dois Exemplo' });
    await w.admin.query(
      `INSERT INTO audit_log (tenant_id, actor_kind, actor_user_id, actor_roles, action, subject_user_id, meta) VALUES ($1, 'user', $2, 'admin', 'access.health_read', $3, $4)`,
      [me.t.tenantId, coach2.id, me.id, JSON.stringify({ consents: ['health'], reason: 'teste' })],
    );
    await w.admin.query(`UPDATE users SET status = 'erased', name = 'Usuário apagado' WHERE id = $1`, [coach2.id]);
    const top = (await history(me.token)).body.items[0];
    expect(top).toMatchObject({ actorName: 'Usuário apagado', actorRole: 'admin', scope: 'health' });
  });
});
