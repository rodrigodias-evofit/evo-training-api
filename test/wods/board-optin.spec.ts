/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Critérios 7 e 16: o nome (e a linha) no quadro só aparece com a opção ligada; dado de treino não exige autorização de saúde.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { movement, newAthlete, setup, wodBody, type Env, type Person } from './support.js';

let env: Env;
let a1: Person;
let a2: Person;
let a3: Person;
let wodId: string;
const coach = () => env.A.tokens.coach;
const board = (token: string) => env.get(`/v1/wods/${wodId}/board`, token);
const entries = (b: any) => b.groups.flatMap((g: any) => g.entries);

beforeAll(async () => {
  env = await setup('boardoptin');
  [a1, a2, a3] = [
    await newAthlete(env.admin, env.A, 'Aluno Exemplo Um'),
    await newAthlete(env.admin, env.A, 'Aluno Exemplo Dois'),
    await newAthlete(env.admin, env.A, 'Aluno Exemplo Três'),
  ] as [Person, Person, Person];
  const made = await env.send('POST', '/v1/wods', coach(), wodBody([movement(env.A.ids.exerciseFreeId!)], { title: 'WOD do quadro' }));
  wodId = made.body.id;
  expect((await env.send('POST', `/v1/wods/${wodId}/publish`, coach(), {}, { 'idempotency-key': randomUUID() })).status).toBe(200);
  // Resultados criados por SQL (o registro pelo celular é da HIST-ET-022): a1 70 s, a2 60 s, a3 50 s.
  for (const [p, ms] of [[a1, 70000], [a2, 60000], [a3, 50000]] as const) {
    await env.admin.query(
      `INSERT INTO wod_results (tenant_id, wod_id, athlete_id, scale, result_kind, time_ms, performed_at) VALUES ($1, $2, $3, 'rx', 'time', $4, now())`,
      [env.A.tenantId, wodId, p.id, ms],
    );
  }
});
afterAll(async () => { await env?.close(); });

describe('opt-in do nome no quadro (critério 7)', () => {
  it('sem ninguém autorizado, o aluno vê só a própria linha', async () => {
    env.optIn.on.clear();
    const r = await board(a1.token);
    expect(r.status).toBe(200);
    expect(entries(r.body).map((e: any) => [e.athleteId, e.isMe, e.athleteName, e.position])).toEqual([[a1.id, true, a1.name, 1]]);
  });
  it('só o aluno 2 autorizou: o aluno 1 vê a si e o aluno 2 (com nome) e nenhuma linha do aluno 3, nem anônima', async () => {
    env.optIn.on.clear();
    env.optIn.on.add(a2.id);
    const r = await board(a1.token);
    const list = entries(r.body);
    expect(list).toHaveLength(2); // conta as linhas: nenhuma anônima do aluno 3
    expect(list.map((e: any) => [e.athleteId, e.isMe, e.athleteName])).toEqual([[a2.id, false, a2.name], [a1.id, true, a1.name]]);
    expect(r.text).not.toContain(a3.id);
    expect(r.text).not.toContain(a3.name);
    expect(r.text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '')).not.toContain('50000'); // ids aleatórios ficam fora da checagem
  });
  it('a posição numera só as linhas que o aluno vê (a linha escondida do aluno 3, que é a mais rápida, não desloca ninguém)', async () => {
    env.optIn.on.clear();
    env.optIn.on.add(a2.id);
    const r = await board(a1.token);
    expect(entries(r.body).map((e: any) => [e.athleteId, e.position])).toEqual([[a2.id, 1], [a1.id, 2]]);
  });
  it('o treinador vê os três, com nome, mesmo sem ninguém autorizado', async () => {
    env.optIn.on.clear();
    const r = await board(coach());
    expect(entries(r.body).map((e: any) => [e.athleteId, e.athleteName, e.isMe, e.position])).toEqual([
      [a3.id, a3.name, false, 1], [a2.id, a2.name, false, 2], [a1.id, a1.name, false, 3],
    ]);
  });
  it('depois de o aluno 2 desligar a opção, o aluno 1 não o vê mais na chamada seguinte', async () => {
    env.optIn.on.clear();
    env.optIn.on.add(a2.id);
    expect(entries((await board(a1.token)).body)).toHaveLength(2);
    env.optIn.on.delete(a2.id);
    const r = await board(a1.token);
    expect(entries(r.body).map((e: any) => e.athleteId)).toEqual([a1.id]);
    expect(r.text).not.toContain(a2.name);
  });
  it('o aluno com a opção desligada continua vendo a própria linha (com nome)', async () => {
    env.optIn.on.clear();
    const r = await board(a3.token);
    expect(entries(r.body).map((e: any) => [e.athleteId, e.isMe, e.athleteName])).toEqual([[a3.id, true, a3.name]]);
  });
  it('linha apagada (deleted_at) nunca aparece, nem para o treinador', async () => {
    const p = await newAthlete(env.admin, env.A, 'Aluno Apagado');
    await env.admin.query(
      `INSERT INTO wod_results (tenant_id, wod_id, athlete_id, scale, result_kind, time_ms, performed_at, deleted_at) VALUES ($1, $2, $3, 'rx', 'time', 10000, now(), now())`,
      [env.A.tenantId, wodId, p.id],
    );
    env.optIn.on.add(p.id);
    expect((await board(coach())).text).not.toContain(p.id);
    expect((await board(a1.token)).text).not.toContain(p.id);
    env.optIn.on.clear();
  });
});

describe('treinador sem vínculo (auditoria final): de quem não ativou o quadro, só vê os alunos com vínculo ativo com ele', () => {
  const other = () => env.A.ids.otherCoachToken!;
  it('sem ninguém autorizado, o treinador sem vínculo vê o quadro vazio, sem nome nem tempo dos alunos', async () => {
    env.optIn.on.clear();
    const r = await board(other());
    expect(r.status).toBe(200);
    expect(entries(r.body)).toEqual([]);
    for (const p of [a1, a2, a3]) {
      expect(r.text).not.toContain(p.id);
      expect(r.text).not.toContain(p.name);
    }
  });
  it('com o aluno 2 autorizado, o treinador sem vínculo vê só o aluno 2, na posição 1', async () => {
    env.optIn.on.clear();
    env.optIn.on.add(a2.id);
    const r = await board(other());
    expect(entries(r.body).map((e: any) => [e.athleteId, e.athleteName, e.position])).toEqual([[a2.id, a2.name, 1]]);
    expect(r.text).not.toContain(a1.name);
    expect(r.text).not.toContain(a3.name);
    env.optIn.on.clear();
  });
  it('administrador que também é treinador, sem vínculo, segue a mesma regra', async () => {
    env.optIn.on.clear();
    expect(entries((await board(env.A.ids.adminCoachToken!)).body)).toEqual([]);
  });
  it('cada treinador vê os seus alunos sem a opção; quem ativou aparece para os dois', async () => {
    env.optIn.on.clear();
    const made = await env.send('POST', '/v1/wods', coach(), wodBody([movement(env.A.ids.exerciseFreeId!)], { title: 'WOD de dois treinadores' }));
    const id = made.body.id;
    expect((await env.send('POST', `/v1/wods/${id}/publish`, coach(), {}, { 'idempotency-key': randomUUID() })).status).toBe(200);
    const mine = await newAthlete(env.admin, env.A, 'Aluno do Outro Treinador', env.A.ids.otherCoachId!);
    for (const [p, ms] of [[a1, 70000], [mine, 60000]] as const) {
      await env.admin.query(
        `INSERT INTO wod_results (tenant_id, wod_id, athlete_id, scale, result_kind, time_ms, performed_at) VALUES ($1, $2, $3, 'rx', 'time', $4, now())`,
        [env.A.tenantId, id, p.id, ms],
      );
    }
    const ids = async (token: string) => entries((await env.get(`/v1/wods/${id}/board`, token)).body).map((e: any) => e.athleteId);
    expect(await ids(coach())).toEqual([a1.id]);
    expect(await ids(other())).toEqual([mine.id]);
    env.optIn.on.add(mine.id);
    expect(await ids(coach())).toEqual([mine.id, a1.id]);
    expect(await ids(other())).toEqual([mine.id]);
    env.optIn.on.clear();
  });
});

describe('dado de treino não depende de autorização (critério 16)', () => {
  it('o aluno sem nenhuma autorização lê o quadro e o WOD publicado pelo contrato de leitura', async () => {
    // Nesta cópia nenhuma autorização foi registrada para nenhum aluno; mesmo assim a leitura funciona.
    const r = await board(a1.token);
    expect(r.status).toBe(200);
    expect(r.body.wodId).toBe(wodId);
  });
});
