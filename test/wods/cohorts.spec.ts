/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Critérios 9 e 11: turmas (rotas 69 a 73).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/app.js';
import { newAthlete, setup, type Env, type Person } from './support.js';

let env: Env;
let mine1: Person; // vinculados ao treinador principal
let mine2: Person;
let theirs: Person; // vinculado a outro treinador
let loose: Person; // sem vínculo
const coach = () => env.A.tokens.coach;
const cohortCount = async () => (await env.admin.query('SELECT count(*)::int AS n FROM cohorts WHERE tenant_id = $1', [env.A.tenantId])).rows[0].n as number;
const create = (name: string, athleteIds: string[], token = coach()) => env.send('POST', '/v1/cohorts', token, { name, athleteIds });

beforeAll(async () => {
  env = await setup('cohorts');
  mine1 = await newAthlete(env.admin, env.A, 'Aluno Meu Um');
  mine2 = await newAthlete(env.admin, env.A, 'Aluno Meu Dois');
  theirs = await newAthlete(env.admin, env.A, 'Aluno do Outro', env.A.ids.otherCoachId!);
  loose = await newAthlete(env.admin, env.A, 'Aluno Sem Vínculo', null);
});
afterAll(async () => { await env?.close(); });

describe('criar e nomes (critério 9)', () => {
  it('cria a turma com os alunos vinculados e devolve CohortDto', async () => {
    const r = await create('Turma das 6h', [mine1.id, mine2.id]);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ name: 'Turma das 6h', memberCount: 2, archivedAt: null });
    expect(r.body.members.map((m: any) => m.name)).toEqual(['Aluno Meu Dois', 'Aluno Meu Um']);
    expect(Object.keys(r.body).sort()).toEqual(['archivedAt', 'createdAt', 'id', 'memberCount', 'members', 'name']);
  });
  it('nome ativo repetido (mesmo com outra caixa e sem acento) responde 409 CONFLICT; depois de arquivar passa', async () => {
    const first = await create('Turma Única', []);
    expect(first.status).toBe(201);
    for (const name of ['turma unica', 'TURMA  ÚNICA', ' Turma Única ']) {
      const dup = await create(name, []);
      expect([name, dup.status, dup.body.error.code]).toEqual([name, 409, 'CONFLICT']);
    }
    expect((await env.send('DELETE', `/v1/cohorts/${first.body.id}`, coach())).status).toBe(204);
    const again = await create('Turma Única', []);
    expect(again.status).toBe(201);
  });
  it('renomear para um nome ativo de outra turma responde 409; o próprio nome passa', async () => {
    const a = await create('Nome A', []);
    await create('Nome B', []);
    expect((await env.send('PATCH', `/v1/cohorts/${a.body.id}`, coach(), { name: 'nome b' })).status).toBe(409);
    expect((await env.send('PATCH', `/v1/cohorts/${a.body.id}`, coach(), { name: 'Nome A' })).status).toBe(200);
    const r = await env.send('PATCH', `/v1/cohorts/${a.body.id}`, coach(), { name: 'Nome A2' });
    expect([r.status, r.body.name]).toEqual([200, 'Nome A2']);
  });
  it('PATCH vazio, nome em branco e nome longo respondem 400', async () => {
    const a = await create('Para Recusar', []);
    for (const body of [{}, { name: '' }, { name: 'x'.repeat(81) }, { name: '   ' }]) {
      expect((await env.send('PATCH', `/v1/cohorts/${a.body.id}`, coach(), body)).status).toBe(400);
    }
    expect((await create('   ', [])).status).toBe(400);
  });
  it('aluno de outro treinador, sem vínculo, inexistente ou de outra equipe: 404 e a turma não é criada', async () => {
    for (const bad of [theirs.id, loose.id, randomUUID(), env.B.athleteId, env.A.coachId]) {
      const before = await cohortCount();
      const r = await create(`Turma Recusada ${bad.slice(0, 4)}`, [mine1.id, bad]);
      expect([bad, r.status, r.body.error.code]).toEqual([bad, 404, 'NOT_FOUND']);
      expect(await cohortCount()).toBe(before);
    }
  });
  it('aluno desativado não entra', async () => {
    const p = await newAthlete(env.admin, env.A, 'Aluno Desativado');
    await env.admin.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [p.id]);
    expect((await create('Turma com desativado', [p.id])).status).toBe(404);
  });
  it('o mesmo aluno em duas turmas é aceito', async () => {
    const one = await create('Dupla Pertença Um', [mine1.id]);
    const two = await create('Dupla Pertença Dois', [mine1.id]);
    expect([one.status, two.status]).toEqual([201, 201]);
  });
  it('lista repetida de alunos e lista com mais de 200 respondem 400', async () => {
    expect((await create('Repetidos', [mine1.id, mine1.id])).status).toBe(400);
    expect((await create('Muitos', Array.from({ length: 201 }, () => randomUUID()))).status).toBe(400);
  });
});

describe('membros (rota 72) e o que cada papel enxerga', () => {
  let cohortId: string;
  beforeAll(async () => {
    cohortId = (await create('Turma de Membros', [mine1.id])).body.id;
    // O aluno do outro treinador entra na turma por SQL (por exemplo, o outro treinador o adicionou).
    await env.admin.query('INSERT INTO cohort_members (tenant_id, cohort_id, athlete_id) VALUES ($1, $2, $3)', [env.A.tenantId, cohortId, theirs.id]);
  });
  const members = (b: any) => b.members.map((m: any) => m.athleteId).sort();

  it('o treinador vê só os alunos vinculados a ele, mas memberCount é o total; o administrador vê todos', async () => {
    const c = (await env.get('/v1/cohorts?limit=100', coach())).body.items.find((i: any) => i.id === cohortId);
    expect(c.memberCount).toBe(2);
    expect(members(c)).toEqual([mine1.id]);
    expect(JSON.stringify(c)).not.toContain(theirs.name);
    const asAdmin = (await env.get('/v1/cohorts?limit=100', env.A.tokens.admin)).body.items.find((i: any) => i.id === cohortId);
    expect(members(asAdmin)).toEqual([mine1.id, theirs.id].sort());
    const other = (await env.get('/v1/cohorts?limit=100', env.A.ids.otherCoachToken!)).body.items.find((i: any) => i.id === cohortId);
    expect([other.memberCount, members(other)]).toEqual([2, [theirs.id]]);
  });
  it('troca a lista: entra quem é vinculado, sai quem faltou; o membro que o treinador não enxerga fica', async () => {
    const r = await env.send('PUT', `/v1/cohorts/${cohortId}/members`, coach(), { athleteIds: [mine2.id] });
    expect(r.status).toBe(200);
    expect(members(r.body)).toEqual([mine2.id]); // mine1 saiu; theirs não aparece para este treinador
    const rows = (await env.admin.query('SELECT athlete_id FROM cohort_members WHERE cohort_id = $1', [cohortId])).rows.map((x) => x.athlete_id).sort();
    expect(rows).toEqual([mine2.id, theirs.id].sort()); // theirs continua
  });
  it('id fora da regra (sem vínculo, de outro treinador e não membro, inexistente): 404 e nada muda', async () => {
    const before = (await env.admin.query('SELECT athlete_id FROM cohort_members WHERE cohort_id = $1 ORDER BY 1', [cohortId])).rows;
    for (const bad of [loose.id, theirs.id, randomUUID(), env.B.athleteId]) {
      const r = await env.send('PUT', `/v1/cohorts/${cohortId}/members`, coach(), { athleteIds: [mine2.id, bad] });
      // theirs já é membro, mas o treinador não o enxerga: não vale como "já membro" para ele
      expect([bad, r.status]).toEqual([bad, 404]);
    }
    expect((await env.admin.query('SELECT athlete_id FROM cohort_members WHERE cohort_id = $1 ORDER BY 1', [cohortId])).rows).toEqual(before);
  });
  it('lista vazia tira os membros visíveis; turma arquivada ou inexistente: 404', async () => {
    const r = await env.send('PUT', `/v1/cohorts/${cohortId}/members`, coach(), { athleteIds: [] });
    expect([r.status, r.body.members]).toEqual([200, []]);
    expect(r.body.memberCount).toBe(1);
    const gone = await create('Turma Arquivável', [mine1.id]);
    await env.send('DELETE', `/v1/cohorts/${gone.body.id}`, coach());
    expect((await env.send('PUT', `/v1/cohorts/${gone.body.id}/members`, coach(), { athleteIds: [] })).status).toBe(404);
    expect((await env.send('PATCH', `/v1/cohorts/${gone.body.id}`, coach(), { name: 'Novo' })).status).toBe(404);
    expect((await env.send('DELETE', `/v1/cohorts/${gone.body.id}`, coach())).status).toBe(404);
    expect((await env.send('PUT', `/v1/cohorts/${randomUUID()}/members`, coach(), { athleteIds: [] })).status).toBe(404);
  });
  it('id malformado responde 400', async () => {
    expect((await env.send('PATCH', '/v1/cohorts/nao-e-uuid', coach(), { name: 'x' })).status).toBe(400);
    expect((await env.send('DELETE', '/v1/cohorts/nao-e-uuid', coach())).status).toBe(400);
  });
});

describe('lista (rota 69)', () => {
  it('arquivadas ficam fora da lista padrão e aparecem com archived=true; a paginação não repete nem pula', async () => {
    const archivedOne = await create('Para Arquivar na Lista', []);
    await env.send('DELETE', `/v1/cohorts/${archivedOne.body.id}`, coach());
    const active = await env.get('/v1/cohorts?limit=100', coach());
    expect(active.body.items.some((i: any) => i.id === archivedOne.body.id)).toBe(false);
    const arch = await env.get('/v1/cohorts?archived=true&limit=100', coach());
    expect(arch.body.items.map((i: any) => i.id)).toContain(archivedOne.body.id);
    expect(arch.body.items.every((i: any) => i.archivedAt !== null)).toBe(true);

    const seen: string[] = [];
    let next: string | null = null;
    for (let i = 0; i < 50; i += 1) {
      const r: any = await env.get(`/v1/cohorts?limit=2${next ? `&cursor=${next}` : ''}`, coach());
      expect(r.status).toBe(200);
      seen.push(...r.body.items.map((x: any) => x.id));
      next = r.body.nextCursor;
      if (!next) break;
      expect(Object.keys(JSON.parse(Buffer.from(next, 'base64url').toString()))).toEqual(['id']);
    }
    expect(new Set(seen).size).toBe(seen.length);
    const all = (await env.admin.query('SELECT id FROM cohorts WHERE tenant_id = $1 AND archived_at IS NULL', [env.A.tenantId])).rows.map((x) => x.id).sort();
    expect([...seen].sort()).toEqual(all);
  });
  it('limit fora de 1 a 100 e archived inválido respondem 400', async () => {
    for (const qs of ['limit=0', 'limit=101', 'archived=talvez']) expect((await env.get(`/v1/cohorts?${qs}`, coach())).status).toBe(400);
  });
});

describe('papéis e login (critérios 9 e 11)', () => {
  it('o administrador lê a lista (69) e recebe 403 ao criar (70) e nas demais', async () => {
    expect((await env.get('/v1/cohorts', env.A.tokens.admin)).status).toBe(200);
    const r = await create('Do administrador', [], env.A.tokens.admin);
    expect([r.status, r.body.error.code]).toEqual([403, 'FORBIDDEN']);
    const target = (await create('Alvo do administrador', [])).body.id;
    expect((await env.send('PATCH', `/v1/cohorts/${target}`, env.A.tokens.admin, { name: 'x' })).status).toBe(403);
    expect((await env.send('PUT', `/v1/cohorts/${target}/members`, env.A.tokens.admin, { athleteIds: [] })).status).toBe(403);
    expect((await env.send('DELETE', `/v1/cohorts/${target}`, env.A.tokens.admin)).status).toBe(403);
  });
  it('sem token 401 e com token de aluno 403 nas cinco rotas de turma', async () => {
    const id = randomUUID();
    const calls: Array<[string, string, unknown]> = [
      ['GET', '/v1/cohorts', undefined], ['POST', '/v1/cohorts', { name: 'x', athleteIds: [] }], ['PATCH', `/v1/cohorts/${id}`, { name: 'x' }],
      ['PUT', `/v1/cohorts/${id}/members`, { athleteIds: [] }], ['DELETE', `/v1/cohorts/${id}`, undefined],
    ];
    for (const [m, p, b] of calls) {
      expect([m, p, (await api<any>(env.app, m, p, { body: b })).status]).toEqual([m, p, 401]);
      expect([m, p, (await api<any>(env.app, m, p, { token: env.A.tokens.athlete, body: b })).status]).toEqual([m, p, 403]);
    }
  });
});
