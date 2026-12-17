/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Critério 6: o aluno nunca vê rascunho, nem por id direto, nem por contagem, nem por código de erro diferente.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WodQueryService } from '../../src/modules/wods/index.js';
import { Db } from '../../src/platform/db/index.js';
import { movement, newAthlete, setup, wodBody, type Env, type Person } from './support.js';

let env: Env;
let member: Person; // aluno da turma 1
let outsider: Person; // aluno da turma 2
let cohort1: string;
let cohort2: string;
const ids: Record<string, string> = {};
const coach = () => env.A.tokens.coach;
const strip = (b: any) => JSON.stringify({ ...b, error: { ...b.error, requestId: '-' } });

async function mk(label: string, over: Record<string, unknown> = {}, publish = false): Promise<string> {
  const made = await env.send('POST', '/v1/wods', coach(), wodBody([movement(env.A.ids.exerciseFreeId!)], { title: label, ...over }));
  expect(made.status, label).toBe(201);
  if (publish) expect((await env.send('POST', `/v1/wods/${made.body.id}/publish`, coach(), {}, { 'idempotency-key': randomUUID() })).status).toBe(200);
  return made.body.id;
}

beforeAll(async () => {
  env = await setup('wodhidden');
  member = await newAthlete(env.admin, env.A, 'Aluno Membro');
  outsider = await newAthlete(env.admin, env.A, 'Aluno Fora');
  cohort1 = (await env.send('POST', '/v1/cohorts', coach(), { name: 'Turma Um', athleteIds: [member.id] })).body.id;
  cohort2 = (await env.send('POST', '/v1/cohorts', coach(), { name: 'Turma Dois', athleteIds: [outsider.id] })).body.id;
  ids.draft = await mk('Rascunho da turma 1', { cohortId: cohort1 });
  ids.draftOpen = await mk('Rascunho da equipe inteira');
  ids.pubCohort1 = await mk('Publicado turma 1', { cohortId: cohort1 }, true);
  ids.pubCohort2 = await mk('Publicado turma 2', { cohortId: cohort2 }, true);
  ids.pubOpen = await mk('Publicado equipe inteira', {}, true);
  ids.archived = await mk('Arquivado', { cohortId: cohort1 }, true);
  await env.admin.query(`UPDATE wods SET state = 'archived' WHERE id = $1`, [ids.archived]);
  // Publicado há 10 dias, da equipe inteira. O gatilho recusa mudar a data depois; por isso a data nasce junto da publicação.
  ids.pubOld = await mk('Publicado há 10 dias');
  await env.admin.query(`UPDATE wods SET state = 'published', published_at = now() - interval '10 days' WHERE id = $1`, [ids.pubOld]);
});
afterAll(async () => { await env?.close(); });

const inTeam = <T>(fn: (svc: WodQueryService) => Promise<T>) => {
  const db = env.app.get(Db);
  const svc = env.app.get(WodQueryService);
  return db.asTenant(env.A.tenantId, () => fn(svc));
};

describe('rota 80, o quadro', () => {
  const board = (id: string, token: string) => env.get(`/v1/wods/${id}/board`, token);
  it('rascunho, WOD de outra turma, arquivado e id inexistente dão o mesmo 404 para o aluno membro', async () => {
    const cases = [ids.draft, ids.draftOpen, ids.pubCohort2, ids.archived, randomUUID()];
    const results = await Promise.all(cases.map((id) => board(id, member.token)));
    expect(results.map((r) => r.status)).toEqual([404, 404, 404, 404, 404]);
    expect(new Set(results.map((r) => strip(r.body))).size).toBe(1);
    expect(results[0]!.body.error.code).toBe('NOT_FOUND');
  });
  it('o aluno lê o quadro do WOD da própria turma e o da equipe inteira', async () => {
    expect((await board(ids.pubCohort1, member.token)).status).toBe(200);
    expect((await board(ids.pubOpen, member.token)).status).toBe(200);
    expect((await board(ids.pubCohort1, outsider.token)).status).toBe(404); // o aluno da outra turma não lê
  });
  it('o treinador lê o quadro do rascunho (vazio)', async () => {
    const r = await board(ids.draft, coach());
    expect([r.status, r.body.groups]).toEqual([200, []]);
  });
  it('as outras rotas de WOD respondem 403 ao aluno com o mesmo corpo, haja ou não o WOD', async () => {
    const real = await env.get(`/v1/wods/${ids.draft}`, member.token);
    const ghost = await env.get(`/v1/wods/${randomUUID()}`, member.token);
    expect([real.status, ghost.status]).toEqual([403, 403]);
    expect(strip(real.body)).toBe(strip(ghost.body));
    const list = await env.get('/v1/wods', member.token);
    expect(list.status).toBe(403);
    expect(list.text).not.toContain('Rascunho');
  });
});

describe('WodQueryService (contrato de leitura da HIST-ET-022)', () => {
  it('publishedForAthlete devolve o publicado da turma dele e o da equipe inteira, e nunca rascunho nem arquivado nem turma alheia', async () => {
    const list = await inTeam((s) => s.publishedForAthlete(member.id, { sinceDays: 30 }));
    expect(list.map((w) => w.id).sort()).toEqual([ids.pubCohort1, ids.pubOpen, ids.pubOld].sort());
    expect(list.every((w) => w.state === 'published')).toBe(true);
    const other = await inTeam((s) => s.publishedForAthlete(outsider.id, { sinceDays: 30 }));
    expect(other.map((w) => w.id).sort()).toEqual([ids.pubCohort2, ids.pubOpen, ids.pubOld].sort());
  });
  it('um aluno sem turma só recebe o WOD da equipe inteira', async () => {
    const lone = await newAthlete(env.admin, env.A, 'Aluno Sem Turma');
    const list = await inTeam((s) => s.publishedForAthlete(lone.id, { sinceDays: 30 }));
    expect(list.map((w) => w.id).sort()).toEqual([ids.pubOpen, ids.pubOld].sort());
  });
  it('sinceDays corta o que foi publicado antes da janela', async () => {
    const list = await inTeam((s) => s.publishedForAthlete(member.id, { sinceDays: 7 }));
    expect(list.map((w) => w.id).sort()).toEqual([ids.pubCohort1, ids.pubOpen].sort());
    const wide = await inTeam((s) => s.publishedForAthlete(member.id, { sinceDays: 30 }));
    expect(wide.map((w) => w.id)).toContain(ids.pubOld);
  });
  it('getPublishedVisibleTo devolve null para rascunho, arquivado, turma alheia, outra equipe e id inexistente', async () => {
    const got = await inTeam((s) => Promise.all([ids.draft, ids.draftOpen, ids.archived, ids.pubCohort2, randomUUID()].map((id) => s.getPublishedVisibleTo(member.id, id))));
    expect(got).toEqual([null, null, null, null, null]);
    const own = await inTeam((s) => s.getPublishedVisibleTo(member.id, ids.pubCohort1));
    expect(own?.id).toBe(ids.pubCohort1);
    const crossTeam = await inTeam((s) => s.getPublishedVisibleTo(member.id, env.B.ids.wodId!));
    expect(crossTeam).toBeNull();
  });
  it('getForRender lê qualquer estado da própria equipe e nada de outra', async () => {
    const draft = await inTeam((s) => s.getForRender(ids.draft));
    expect(draft?.state).toBe('draft');
    expect(await inTeam((s) => s.getForRender(env.B.ids.wodId!))).toBeNull();
  });
});
