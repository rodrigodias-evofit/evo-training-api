/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Critério 10: rota 46.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newExercise, setup, type Env } from './support.js';

let env: Env;
let owner: string; // exige barbell e bench
let freeId: string;
let withBarbell: string;
let archived: string;
let otherTeam: string;
const put = (id: string, substitutes: unknown[], role: 'admin' | 'coach' | 'athlete' = 'coach') =>
  env.send('PUT', `/v1/catalog/exercises/${id}/substitutes`, env.as(role), { substitutes });
const mk = async (namePt: string, equipment: string[] = []) => (await env.send('POST', '/v1/catalog/exercises', env.as('coach'), newExercise({ namePt, equipment }))).body.id as string;
const stored = async () => (await env.admin.query('SELECT missing_equipment_code AS m, substitute_id AS s FROM exercise_substitutes WHERE exercise_id = $1 ORDER BY 1', [owner])).rows;
const refused = (r: any, index: number, reason: string) => expect([r.status, r.body.error.code, r.body.error.details]).toEqual([422, 'SUBSTITUTE_INVALID', [{ index, reason }]]);

beforeAll(async () => {
  env = await setup('catsubs');
  owner = await mk('Dono Dois Equipamentos', ['barbell', 'bench']);
  freeId = await mk('Substituto Livre');
  withBarbell = await mk('Outro Com Barra', ['barbell']);
  archived = await mk('Substituto Arquivado');
  await env.send('DELETE', `/v1/catalog/exercises/${archived}`, env.as('coach'));
  otherTeam = env.B.ids.exerciseFreeId;
});
afterAll(async () => { await env?.close(); });

describe('PUT /v1/catalog/exercises/:id/substitutes', () => {
  it('define um substituto por equipamento ausente (de equipe e da base)', async () => {
    const baseDb = (await env.admin.query(`SELECT id FROM exercises WHERE slug = 'dumbbell_row'`)).rows[0].id as string; // exige só dumbbell
    const r = await put(owner, [{ missingEquipmentCode: 'barbell', substituteId: freeId }, { missingEquipmentCode: 'bench', substituteId: baseDb }]);
    expect(r.status).toBe(200);
    expect(r.body.substitutes).toEqual([
      { missingEquipmentCode: 'barbell', substitute: { id: freeId, slug: 'substituto_livre', namePt: 'Substituto Livre' } },
      { missingEquipmentCode: 'bench', substitute: { id: baseDb, slug: 'dumbbell_row', namePt: 'Remada com halter' } },
    ]);
    expect((await env.admin.query('SELECT tenant_id FROM exercise_substitutes WHERE exercise_id = $1', [owner])).rows.every((x) => x.tenant_id === env.A.tenantId)).toBe(true);
  });
  it('a chamada troca a lista inteira; lista vazia apaga todos', async () => {
    expect((await put(owner, [{ missingEquipmentCode: 'barbell', substituteId: freeId }])).body.substitutes).toHaveLength(1);
    expect(await stored()).toEqual([{ m: 'barbell', s: freeId }]);
    expect((await put(owner, [])).body).toEqual({ substitutes: [] });
    expect(await stored()).toEqual([]);
  });
  it.each([
    ['equipamento que o exercício não exige', 'band', () => freeId, 'not_required'],
    ['o próprio exercício', 'barbell', () => owner, 'self'],
    ['substituto que exige o equipamento ausente', 'barbell', () => withBarbell, 'requires_missing'],
    ['substituto arquivado', 'barbell', () => archived, 'archived'],
    ['substituto de outra equipe', 'barbell', () => otherTeam, 'not_found'],
    ['substituto inexistente', 'barbell', () => randomUUID(), 'not_found'],
  ])('recusa %s e não grava nada', async (_n, code, sub, reason) => {
    await put(owner, [{ missingEquipmentCode: 'bench', substituteId: freeId }]);
    const before = await stored();
    refused(await put(owner, [{ missingEquipmentCode: 'bench', substituteId: freeId }, { missingEquipmentCode: code, substituteId: sub() }]), 1, reason);
    expect(await stored()).toEqual(before);
  });
  it('recusa equipamento repetido (duplicate) e nada é gravado', async () => {
    await put(owner, []);
    refused(await put(owner, [{ missingEquipmentCode: 'barbell', substituteId: freeId }, { missingEquipmentCode: 'barbell', substituteId: freeId }]), 1, 'duplicate');
    expect(await stored()).toEqual([]);
  });
  it('troca de equipe e papel: base 403, outra equipe 404, aluno 403, id fora do formato 400', async () => {
    expect((await put(env.B.ids.exerciseId, [])).status).toBe(404);
    expect((await put(owner, [], 'athlete')).status).toBe(403);
    expect((await env.send('PUT', '/v1/catalog/exercises/xyz/substitutes', env.as('coach'), { substitutes: [] })).status).toBe(400);
    expect((await env.send('PUT', `/v1/catalog/exercises/${owner}/substitutes`, env.as('coach'), { substitutes: [{ missingEquipmentCode: 'barbell' }] })).status).toBe(400);
  });
  it('o administrador também define', async () => {
    expect((await put(owner, [{ missingEquipmentCode: 'barbell', substituteId: freeId }], 'admin')).status).toBe(200);
  });
});
