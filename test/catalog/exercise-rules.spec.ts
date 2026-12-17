// Critérios 8, 9 e a parte de API do 15: rotas 43, 44 e 45.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newExercise, setup, type Env } from './support.js';

let env: Env;
const post = (body: unknown, role: 'admin' | 'coach' | 'athlete' = 'coach') => env.send('POST', '/v1/catalog/exercises', env.as(role), body);
const rowCount = async () => (await env.admin.query('SELECT count(*)::int AS n FROM exercises')).rows[0].n as number;
const baseId = async (slug: string) => (await env.admin.query('SELECT id FROM exercises WHERE tenant_id IS NULL AND slug = $1', [slug])).rows[0].id as string;

beforeAll(async () => { env = await setup('catrules'); });
afterAll(async () => { await env?.close(); });

describe('POST /v1/catalog/exercises', () => {
  it('cria exercício da equipe com slug gerado e repetido vira _2', async () => {
    const r = await post(newExercise({ equipment: ['bench'] }));
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      slug: 'agachamento_bulgaro_exemplo', scope: 'team', archived: false, highImpact: false, isTechnique: false, equipment: ['bench'], substitutes: [],
      videoQuery: 'agachamento bulgaro exemplo execucao', stressRegions: ['hip', 'knee'],
    });
    const row = (await env.admin.query('SELECT tenant_id, created_by, name_key FROM exercises WHERE id = $1', [r.body.id])).rows[0];
    expect(row).toEqual({ tenant_id: env.A.tenantId, created_by: env.A.coachId, name_key: 'agachamento bulgaro exemplo' });
    expect((await env.admin.query('SELECT tenant_id FROM exercise_equipment WHERE exercise_id = $1', [r.body.id])).rows).toEqual([{ tenant_id: env.A.tenantId }]);
    // o mesmo nome é recusado; o slug _2 aparece quando o nome muda mas gera o mesmo slug
    expect((await post(newExercise())).status).toBe(409);
    const second = await post(newExercise({ namePt: 'Agachamento, Búlgaro Exemplo!' }));
    expect(second.status).toBe(201);
    expect(second.body.slug).toBe('agachamento_bulgaro_exemplo_2');
    const third = await post(newExercise({ namePt: 'Agachamento - Búlgaro - Exemplo' }));
    expect(third.body.slug).toBe('agachamento_bulgaro_exemplo_3');
  });
  it('nome igual ao de um base visível (inclusive em outra caixa) dá EXERCISE_NAME_TAKEN e nada é gravado', async () => {
    const before = await rowCount();
    for (const namePt of ['Agachamento livre', 'AGACHAMENTO LIVRE', 'agáchamento livre']) {
      const r = await post(newExercise({ namePt }));
      expect([r.status, r.body.error.code]).toEqual([409, 'EXERCISE_NAME_TAKEN']);
    }
    expect(await rowCount()).toBe(before);
  });
  it('nome igual ao de outro da equipe dá 409; nome igual ao de um exercício da outra equipe passa', async () => {
    expect((await post(newExercise({ namePt: 'Livre Exemplo A' }))).status).toBe(409);
    expect((await post(newExercise({ namePt: 'Livre Exemplo B' }))).status).toBe(201);
  });
  it('nome igual ao de um base arquivado passa', async () => {
    await env.admin.query(`UPDATE exercises SET archived_at = now() WHERE tenant_id IS NULL AND slug = 'plank'`);
    expect((await post(newExercise({ namePt: 'Prancha' }))).status).toBe(201);
    await env.admin.query(`UPDATE exercises SET archived_at = NULL WHERE tenant_id IS NULL AND slug = 'plank'`);
  });
  it('videoQuery inválida dá VIDEO_QUERY_INVALID; sem ela, é gerada do nome', async () => {
    for (const videoQuery of ['Remada Exemplo execucao', 'remada exemplo', 'remada & exemplo execucao']) {
      const r = await post(newExercise({ namePt: 'Remada Teste', videoQuery }));
      expect([r.status, r.body.error.code]).toEqual([422, 'VIDEO_QUERY_INVALID']);
    }
    const ok = await post(newExercise({ namePt: 'Remada Exemplo' }));
    expect(ok.body.videoQuery).toBe('remada exemplo execucao');
    expect((await post(newExercise({ namePt: '!!!' }))).status).toBe(422);
  });
  it('aluno recebe 403; equipamento ou padrão desconhecido dá 422; nada é gravado', async () => {
    const before = await rowCount();
    expect((await post(newExercise({ namePt: 'Aluno Tenta' }), 'athlete')).status).toBe(403);
    expect((await post(newExercise({ namePt: 'Equip Ruim', equipment: ['foguete'] }))).status).toBe(422);
    expect((await post(newExercise({ namePt: 'Padrao Ruim', patternCode: 'voo' }))).status).toBe(422);
    expect(await rowCount()).toBe(before);
  });
  it('região obrigatória: sem campo, lista vazia, other ou repetida são recusadas e nada é gravado', async () => {
    const before = await rowCount();
    const { stressRegions: _omit, ...semRegiao } = newExercise({ namePt: 'Sem Regiao' });
    void _omit;
    for (const body of [semRegiao, newExercise({ namePt: 'Vazia', stressRegions: [] }), newExercise({ namePt: 'Outra', stressRegions: ['other'] }), newExercise({ namePt: 'Repetida', stressRegions: ['knee', 'knee'] })]) {
      const r = await post(body);
      expect([400, 422]).toContain(r.status);
      expect(r.body.error.code).toBe('VALIDATION_FAILED');
    }
    expect(await rowCount()).toBe(before);
  });
  it('a lista de equipamento com mais de 6 ou repetida é recusada', async () => {
    expect((await post(newExercise({ namePt: 'Muito', equipment: ['barbell', 'plates', 'rack', 'bench', 'box', 'band', 'sled'] }))).status).toBe(400);
    expect((await post(newExercise({ namePt: 'Repete', equipment: ['band', 'band'] }))).status).toBe(400);
  });
  it('o administrador também cria', async () => {
    expect((await post(newExercise({ namePt: 'Criado Pelo Admin' }), 'admin')).status).toBe(201);
  });
});

describe('PATCH e DELETE', () => {
  const patch = (id: string, body: unknown, role: 'admin' | 'coach' | 'athlete' = 'coach') => env.send('PATCH', `/v1/catalog/exercises/${id}`, env.as(role), body);
  it('exercício base: 403 EXERCISE_READONLY sem alterar nada', async () => {
    const id = await baseId('back_squat');
    const r = await patch(id, { namePt: 'Outro nome' });
    expect([r.status, r.body.error.code]).toEqual([403, 'EXERCISE_READONLY']);
    const d = await env.send('DELETE', `/v1/catalog/exercises/${id}`, env.as('coach'));
    expect([d.status, d.body.error.code]).toEqual([403, 'EXERCISE_READONLY']);
    expect((await env.send('PUT', `/v1/catalog/exercises/${id}/substitutes`, env.as('coach'), { substitutes: [] })).status).toBe(403);
    const row = (await env.admin.query('SELECT name_pt, archived_at FROM exercises WHERE id = $1', [id])).rows[0];
    expect(row).toEqual({ name_pt: 'Agachamento costas', archived_at: null });
  });
  it('de outra equipe: 404; aluno: 403', async () => {
    expect((await patch(env.B.ids.exerciseId, { namePt: 'X' })).status).toBe(404);
    expect((await env.send('DELETE', `/v1/catalog/exercises/${env.B.ids.exerciseId}`, env.as('coach'))).status).toBe(404);
    expect((await patch(env.A.ids.exerciseId, { namePt: 'X' }, 'athlete')).status).toBe(403);
    expect((await env.admin.query('SELECT name_pt FROM exercises WHERE id = $1', [env.B.ids.exerciseId])).rows[0].name_pt).toBe('Agachamento Exemplo B');
  });
  it('editar o nome recalcula name_key e repete a checagem; o próprio nome atual passa', async () => {
    const id = env.A.ids.exerciseFreeId;
    expect((await patch(id, { namePt: 'LIVRE EXEMPLO A' })).status).toBe(200);
    expect((await patch(id, { namePt: 'Agachamento livre' })).status).toBe(409);
    expect((await patch(id, { namePt: 'Agachamento Exemplo A' })).status).toBe(409);
    const ok = await patch(id, { namePt: 'Livre Renomeado A' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ namePt: 'Livre Renomeado A', slug: 'livre_exemplo_a' });
    expect((await env.admin.query('SELECT name_key FROM exercises WHERE id = $1', [id])).rows[0].name_key).toBe('livre renomeado a');
  });
  it('PATCH sem highImpact não zera o campo; videoQuery inválida dá 422; região vazia é recusada', async () => {
    const made = await env.send('POST', '/v1/catalog/exercises', env.as('coach'), newExercise({ namePt: 'Salto Exemplo', highImpact: true, isTechnique: true }));
    const id = made.body.id as string;
    const r = await patch(id, { kind: 'cardio' });
    expect(r.body).toMatchObject({ kind: 'cardio', highImpact: true, isTechnique: true });
    expect((await patch(id, { videoQuery: 'Ruim' })).body.error.code).toBe('VIDEO_QUERY_INVALID');
    for (const stressRegions of [[], ['other']]) expect((await patch(id, { stressRegions })).body.error.code).toBe('VALIDATION_FAILED');
    expect((await patch(id, { stressRegions: ['neck', 'knee'] })).body.stressRegions).toEqual(['neck', 'knee']);
    expect((await patch(id, { patternCode: 'voo' })).status).toBe(422);
    expect((await patch(id, {})).status).toBe(200);
  });
  it('tirar um equipamento apaga o substituto dele', async () => {
    const id = env.A.ids.exerciseId; // exige barbell e tem substituto livre
    expect((await env.get(`/v1/catalog/exercises/${id}`, env.as('coach'))).body.substitutes).toHaveLength(1);
    const r = await patch(id, { equipment: ['band'] });
    expect(r.status).toBe(200);
    expect(r.body.equipment).toEqual(['band']);
    expect(r.body.substitutes).toEqual([]);
    expect((await env.admin.query('SELECT 1 FROM exercise_substitutes WHERE exercise_id = $1', [id])).rowCount).toBe(0);
  });
  it('incluir no substituto o equipamento que ele cobria apaga a ligação (o substituto passaria a exigir o equipamento ausente)', async () => {
    const owner = (await env.send('POST', '/v1/catalog/exercises', env.as('coach'), newExercise({ namePt: 'Dono Do Subst', equipment: ['kettlebell'] }))).body.id as string;
    const sub = (await env.send('POST', '/v1/catalog/exercises', env.as('coach'), newExercise({ namePt: 'Subst Livre' }))).body.id as string;
    expect((await env.send('PUT', `/v1/catalog/exercises/${owner}/substitutes`, env.as('coach'), { substitutes: [{ missingEquipmentCode: 'kettlebell', substituteId: sub }] })).status).toBe(200);
    expect((await patch(sub, { equipment: ['kettlebell'] })).status).toBe(200);
    expect((await env.get(`/v1/catalog/exercises/${owner}`, env.as('coach'))).body.substitutes).toEqual([]);
  });
  it('DELETE arquiva, repetir dá 204 de novo e mantém o primeiro archived_at', async () => {
    const id = (await env.send('POST', '/v1/catalog/exercises', env.as('coach'), newExercise({ namePt: 'Para Arquivar' }))).body.id as string;
    expect((await env.send('DELETE', `/v1/catalog/exercises/${id}`, env.as('coach'))).status).toBe(204);
    const first = (await env.admin.query('SELECT archived_at FROM exercises WHERE id = $1', [id])).rows[0].archived_at as Date;
    expect(first).not.toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect((await env.send('DELETE', `/v1/catalog/exercises/${id}`, env.as('admin'))).status).toBe(204);
    expect((await env.admin.query('SELECT archived_at FROM exercises WHERE id = $1', [id])).rows[0].archived_at).toEqual(first);
    expect((await env.admin.query('SELECT 1 FROM exercises WHERE id = $1', [id])).rowCount).toBe(1); // arquivar não apaga a linha
    expect((await env.send('DELETE', `/v1/catalog/exercises/${id}`, env.as('athlete'))).status).toBe(403);
  });
});
