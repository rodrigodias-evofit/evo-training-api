// Auditoria final da v0.7.0 (achado LOW): publicar revalida a turma final do WOD, venha ela do corpo ou do rascunho.
// Antes, sem `cohortId` no corpo, a turma gravada no rascunho não era conferida e o WOD saía publicado para uma turma arquivada.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { movement, setup, wodBody, type Env } from './support.js';

let env: Env;
const coach = () => env.A.tokens.coach;
const publish = (id: string, body: Record<string, unknown> = {}) => env.send('POST', `/v1/wods/${id}/publish`, coach(), body, { 'idempotency-key': randomUUID() });
const stateOf = async (id: string): Promise<string> => (await env.admin.query('SELECT state FROM wods WHERE id = $1', [id])).rows[0].state as string;
const pdfArtifacts = async (wodId: string): Promise<number> =>
  Number((await env.admin.query('SELECT count(*) AS n FROM pdf_artifacts WHERE wod_id = $1', [wodId])).rows[0].n);

beforeAll(async () => { env = await setup('wodpubcoh'); });
afterAll(async () => { await env?.close(); });

async function draftWithCohort(name: string): Promise<{ wodId: string; cohortId: string }> {
  const c = await env.send('POST', '/v1/cohorts', coach(), { name, athleteIds: [] });
  expect(c.status, c.text).toBe(201);
  const made = await env.send('POST', '/v1/wods', coach(), wodBody([movement(env.A.ids.exerciseFreeId!)], { title: `WOD ${name}`, cohortId: c.body.id }));
  expect(made.status, made.text).toBe(201);
  return { wodId: made.body.id as string, cohortId: c.body.id as string };
}

describe('publicar revalida a turma do rascunho', () => {
  it('rascunho com a turma X, X arquivada, publicar sem cohortId: 404 NOT_FOUND e o WOD continua draft, sem PDF', async () => {
    const { wodId, cohortId } = await draftWithCohort('Turma Arquivada Depois');
    expect((await env.send('DELETE', `/v1/cohorts/${cohortId}`, coach())).status).toBe(204);
    const r = await publish(wodId);
    expect([r.status, r.body?.error?.code]).toEqual([404, 'NOT_FOUND']);
    expect(await stateOf(wodId)).toBe('draft');
    expect(await pdfArtifacts(wodId)).toBe(0);
  });

  it('controle: turma do rascunho ativa, publicar sem cohortId publica; cohortId null no corpo tira a turma arquivada e publica', async () => {
    const ok = await draftWithCohort('Turma Ativa');
    const r = await publish(ok.wodId);
    expect(r.status, r.text).toBe(200);
    expect(await stateOf(ok.wodId)).toBe('published');

    const off = await draftWithCohort('Turma Arquivada Sem Uso');
    expect((await env.send('DELETE', `/v1/cohorts/${off.cohortId}`, coach())).status).toBe(204);
    const r2 = await publish(off.wodId, { cohortId: null });
    expect(r2.status, r2.text).toBe(200);
    expect(r2.body.cohortId).toBeNull();
  });
});
