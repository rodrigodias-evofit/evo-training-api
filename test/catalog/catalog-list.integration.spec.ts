/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Critérios 6 e 7: rotas 41 e 42.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newExercise, setup, type Env } from './support.js';

let env: Env;
const cur = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
const list = (qs: string, token = env.as('athlete')) => env.get(`/v1/catalog/exercises${qs}`, token);
async function all(qs: string, token = env.as('athlete')): Promise<any[]> {
  const out: any[] = [];
  let next: string | null = null;
  for (let i = 0; i < 20; i += 1) {
    const r: any = await list(`?limit=50${qs}${next ? `&cursor=${next}` : ''}`, token);
    expect(r.status).toBe(200);
    out.push(...r.body.items);
    next = r.body.nextCursor;
    if (!next) break;
  }
  return out;
}
let teamAId: string;
let archivedId: string;

beforeAll(async () => {
  env = await setup('catlist');
  const made = await env.send('POST', '/v1/catalog/exercises', env.as('coach'), newExercise({ namePt: 'Agachamento da Equipe A', patternCode: 'squat', equipment: ['dumbbell'] }));
  expect(made.status).toBe(201);
  teamAId = made.body.id;
  const arch = await env.send('POST', '/v1/catalog/exercises', env.as('coach'), newExercise({ namePt: 'Antigo da Equipe A' }));
  archivedId = arch.body.id;
  expect((await env.send('DELETE', `/v1/catalog/exercises/${archivedId}`, env.as('coach'))).status).toBe(204);
});
afterAll(async () => { await env?.close(); });

describe('GET /v1/catalog/exercises', () => {
  it.each(['admin', 'coach', 'athlete'] as const)('%s vê os 120 base mais os da própria equipe (sem arquivados)', async (role) => {
    const items = await all('', env.as(role));
    const base = items.filter((i) => i.scope === 'base');
    expect(base).toHaveLength(120);
    expect(items.filter((i) => i.scope === 'team').map((i) => i.id).sort()).toEqual([env.A.ids.exerciseFreeId, env.A.ids.exerciseId, teamAId].sort());
    expect(items.some((i) => i.id === archivedId)).toBe(false);
  });
  it('a equipe B não vê os da A', async () => {
    const items = await all('', env.as('coach', env.B));
    expect(items.filter((i) => i.scope === 'team').map((i) => i.id).sort()).toEqual([env.B.ids.exerciseFreeId, env.B.ids.exerciseId].sort());
  });
  it('percorre os 120 com limit=50 sem repetir nem pular, e o cursor leva só o id', async () => {
    const first = await list('?limit=50&includeArchived=false');
    expect(first.body.items).toHaveLength(50);
    expect(Object.keys(JSON.parse(Buffer.from(first.body.nextCursor, 'base64url').toString()))).toEqual(['id']);
    const items = await all('');
    const ids = items.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    const keys = items.map((i) => i.namePt.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());
    expect([...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).length).toBe(keys.length);
    const direct = await env.admin.query(`SELECT id FROM exercises WHERE (tenant_id IS NULL OR tenant_id = $1) AND archived_at IS NULL ORDER BY name_key, id`, [env.A.tenantId]);
    expect(ids).toEqual(direct.rows.map((r) => r.id));
  });
  it('q casa sem acento e sem caixa', async () => {
    const want = (await all('&q=agachamento')).map((i) => i.id).sort();
    expect(want.length).toBeGreaterThan(10);
    for (const q of ['AGACHAMENTO', 'ag%C3%A1chamento']) expect((await all(`&q=${q}`)).map((i) => i.id).sort()).toEqual(want);
  });
  it('q com % e _ não casa tudo', async () => {
    expect((await list(`?q=${encodeURIComponent('50%_x')}`)).body.items).toEqual([]);
    expect((await list(`?q=${encodeURIComponent('%')}`)).body.items).toEqual([]);
  });
  it('pattern=hinge devolve 12; kind=cardio só cardio', async () => {
    expect(await all('&pattern=hinge')).toHaveLength(12);
    const cardio = await all('&kind=cardio');
    expect(cardio.length).toBe(9);
    expect(cardio.every((i) => i.kind === 'cardio')).toBe(true);
  });
  it('equipment exige algum dos códigos, não todos', async () => {
    const items = await all('&equipment=dumbbell,kettlebell');
    expect(items.length).toBeGreaterThan(5);
    expect(items.every((i) => i.equipment.includes('dumbbell') || i.equipment.includes('kettlebell'))).toBe(true);
    const onlyDb = await all('&equipment=dumbbell');
    const onlyKb = await all('&equipment=kettlebell');
    expect(new Set(items.map((i) => i.id))).toEqual(new Set([...onlyDb, ...onlyKb].map((i) => i.id)));
    expect(items.some((i) => i.equipment.includes('dumbbell') && i.equipment.includes('barbell'))).toBe(false);
  });
  it('arquivado só aparece com includeArchived=true para treinador e administrador, e é ignorado para aluno', async () => {
    expect((await all('&includeArchived=true', env.as('coach'))).some((i) => i.id === archivedId && i.archived)).toBe(true);
    expect((await all('&includeArchived=true', env.as('admin'))).some((i) => i.id === archivedId)).toBe(true);
    expect((await all('&includeArchived=true', env.as('athlete'))).some((i) => i.id === archivedId)).toBe(false);
  });
  it('código de padrão ou equipamento desconhecido dá 422; tipo e limite fora do formato dão 400', async () => {
    expect((await list('?pattern=voo')).status).toBe(422);
    expect((await list('?equipment=barbell,foguete')).status).toBe(422);
    expect((await list('?kind=mistico')).status).toBe(400);
    expect((await list('?limit=0')).status).toBe(400);
    expect((await list('?limit=101')).status).toBe(400);
  });
  it('cursor ruim ou de item de outra equipe dá 400', async () => {
    expect((await list('?cursor=nao-e-cursor')).status).toBe(400);
    expect((await list(`?cursor=${cur({ id: randomUUID() })}`)).status).toBe(400);
    expect((await list(`?cursor=${cur({ id: env.B.ids.exerciseId })}`)).status).toBe(400);
    expect((await list(`?cursor=${cur({ nameKey: 'a', id: '-'.repeat(36) })}`)).status).toBe(400);
  });
  it('os campos do item são os do contrato', async () => {
    const r = await list('?q=agachamento%20costas');
    expect(r.body.items[0]).toEqual({
      id: expect.any(String), slug: 'back_squat', namePt: 'Agachamento costas', patternCode: 'squat', kind: 'strength', isTechnique: false, highImpact: false,
      stressRegions: ['shoulder', 'upper_back', 'lower_back', 'hip', 'knee', 'ankle_foot'], videoQuery: 'back squat agachamento costas execucao', equipment: ['barbell', 'rack'],
      scope: 'base', archived: false,
    });
  });
});

describe('GET /v1/catalog/exercises/:id', () => {
  it('devolve o detalhe com substitutos', async () => {
    const base = (await list('?q=agachamento%20costas')).body.items[0];
    const r = await env.get(`/v1/catalog/exercises/${base.id}`, env.as('athlete'));
    expect(r.status).toBe(200);
    expect(r.body.substitutes).toEqual([{ missingEquipmentCode: 'barbell', substitute: { id: expect.any(String), slug: 'goblet_squat', namePt: 'Agachamento goblet' } }]);
  });
  it('outra equipe, inexistente e arquivado para o aluno dão 404 com corpo igual', async () => {
    const responses = [
      await env.get(`/v1/catalog/exercises/${env.B.ids.exerciseId}`, env.as('coach')),
      await env.get(`/v1/catalog/exercises/${randomUUID()}`, env.as('coach')),
      await env.get(`/v1/catalog/exercises/${archivedId}`, env.as('athlete')),
    ];
    for (const r of responses) expect(r.status).toBe(404);
    const norm = responses.map((r) => ({ ...r.body.error, requestId: 'x' }));
    expect(norm[1]).toEqual(norm[0]);
    expect(norm[2]).toEqual(norm[0]);
  });
  it('o arquivado aparece para treinador e administrador; id mal formado dá 400', async () => {
    expect((await env.get(`/v1/catalog/exercises/${archivedId}`, env.as('coach'))).body.archived).toBe(true);
    expect((await env.get(`/v1/catalog/exercises/${archivedId}`, env.as('admin'))).status).toBe(200);
    expect((await env.get('/v1/catalog/exercises/xyz', env.as('coach'))).status).toBe(400);
  });
});
