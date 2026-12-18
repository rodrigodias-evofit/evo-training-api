/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Critério 5: WOD publicado não muda, no banco (papel app) e na API.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asApp, attempt, movement, setup, wodBody, wodChecksum, type Env } from './support.js';

let env: Env;
let published: any; // WOD publicado pela API
let draft: any; // outro rascunho, para provar que mover bloco entre WOD também é recusado
const coach = () => env.A.tokens.coach;
const insufficient = '42501';

beforeAll(async () => {
  env = await setup('wodimm');
  const free = env.A.ids.exerciseFreeId!;
  const made = await env.send('POST', '/v1/wods', coach(), wodBody([movement(free, { reps: 21 })], { title: 'Para publicar' }));
  expect(made.status).toBe(201);
  const pub = await env.send('POST', `/v1/wods/${made.body.id}/publish`, coach(), {}, { 'idempotency-key': randomUUID() });
  expect(pub.status).toBe(200);
  published = pub.body;
  draft = (await env.send('POST', '/v1/wods', coach(), wodBody([movement(free)], { title: 'Rascunho vizinho' }))).body;
});
afterAll(async () => { await env?.close(); });

/** Tudo que o papel `app` tenta fazer num WOD publicado. Cada item devolve o código do erro, ou 'ok' se o banco deixou passar. */
async function attacks(): Promise<Record<string, string>> {
  const block = published.blocks[0];
  const move = block.movements[0];
  const draftBlock = draft.blocks[0];
  return asApp(env.td.appUrl, env.A.tenantId, async (c) => ({
    'UPDATE wods': await attempt(c, `UPDATE wods SET title = 'Trocado' WHERE id = $1`, [published.id]),
    'UPDATE wods (estado volta a rascunho)': await attempt(c, `UPDATE wods SET state = 'draft' WHERE id = $1`, [published.id]),
    'UPDATE wods (arquiva e muda o título)': await attempt(c, `UPDATE wods SET state = 'archived', title = 'x' WHERE id = $1`, [published.id]),
    'DELETE wods': await attempt(c, 'DELETE FROM wods WHERE id = $1', [published.id]),
    'INSERT wod_blocks': await attempt(c, `INSERT INTO wod_blocks (tenant_id, wod_id, position) VALUES (app_tenant_id(), $1, 9)`, [published.id]),
    'UPDATE wod_blocks': await attempt(c, `UPDATE wod_blocks SET title = 'x' WHERE id = $1`, [block.id]),
    'DELETE wod_blocks': await attempt(c, 'DELETE FROM wod_blocks WHERE id = $1', [block.id]),
    'INSERT wod_movements': await attempt(c, `INSERT INTO wod_movements (tenant_id, block_id, position, exercise_id, reps) VALUES (app_tenant_id(), $1, 9, $2, 5)`, [block.id, move.exerciseId]),
    'UPDATE wod_movements': await attempt(c, 'UPDATE wod_movements SET reps = 1 WHERE id = $1', [move.id]),
    'DELETE wod_movements': await attempt(c, 'DELETE FROM wod_movements WHERE id = $1', [move.id]),
    // Tirar um bloco do WOD publicado para um rascunho (e o contrário) também muda o publicado.
    'UPDATE wod_blocks (leva o bloco para um rascunho)': await attempt(c, 'UPDATE wod_blocks SET wod_id = $1, position = 7 WHERE id = $2', [draft.id, block.id]),
    'UPDATE wod_blocks (traz bloco de rascunho)': await attempt(c, 'UPDATE wod_blocks SET wod_id = $1, position = 8 WHERE id = $2', [published.id, draftBlock.id]),
    'UPDATE wod_movements (leva o movimento para um rascunho)': await attempt(c, 'UPDATE wod_movements SET block_id = $1, position = 7 WHERE id = $2', [draftBlock.id, move.id]),
  }));
}

describe('no banco, como papel app', () => {
  it('toda tentativa de mudar o WOD publicado, os blocos ou os movimentos falha com insufficient_privilege', async () => {
    const r = await attacks();
    expect(r).toEqual(Object.fromEntries(Object.keys(r).map((k) => [k, insufficient])));
  });
  it('o rascunho continua editável e apagável pelo papel app (controle positivo)', async () => {
    await asApp(env.td.appUrl, env.A.tenantId, async (c) => {
      expect(await attempt(c, `UPDATE wods SET title = 'Novo título' WHERE id = $1`, [draft.id])).toBe('ok');
      expect(await attempt(c, 'UPDATE wod_movements SET reps = 12 WHERE id = $1', [draft.blocks[0].movements[0].id])).toBe('ok');
      expect(await attempt(c, 'DELETE FROM wods WHERE id = $1', [draft.id])).toBe('ok'); // apaga também os blocos e movimentos
    });
  });
  it('o único passo aceito é publicado -> arquivado, sem outra mudança no mesmo comando', async () => {
    await asApp(env.td.appUrl, env.A.tenantId, async (c) => {
      expect(await attempt(c, `UPDATE wods SET state = 'archived' WHERE id = $1`, [published.id])).toBe('ok');
    });
  });
  it('o teste enxerga a falta de proteção: sem os gatilhos, o mesmo ataque passa', async () => {
    const triggers: Array<[string, string]> = [['wods', 'wods_immutable'], ['wod_blocks', 'wod_blocks_immutable'], ['wod_movements', 'wod_movements_immutable']];
    for (const [t, g] of triggers) await env.admin.query(`ALTER TABLE ${t} DISABLE TRIGGER ${g}`);
    try {
      const r = await attacks();
      expect(Object.values(r).filter((v) => v === 'ok').length).toBeGreaterThanOrEqual(10);
    } finally {
      for (const [t, g] of triggers) await env.admin.query(`ALTER TABLE ${t} ENABLE TRIGGER ${g}`);
    }
    const again = await attacks();
    expect(Object.values(again).every((v) => v === insufficient)).toBe(true);
  });
});

describe('na API', () => {
  let pub2: any;
  beforeAll(async () => {
    const made = await env.send('POST', '/v1/wods', coach(), wodBody([movement(env.A.ids.exerciseFreeId!, { reps: 15 })], { title: 'Segundo publicado' }));
    pub2 = (await env.send('POST', `/v1/wods/${made.body.id}/publish`, coach(), {}, { 'idempotency-key': randomUUID() })).body;
  });
  it('PUT em WOD publicado responde 409 WOD_NOT_EDITABLE e nada muda', async () => {
    const before = await wodChecksum(env.admin, pub2.id);
    const r = await env.send('PUT', `/v1/wods/${pub2.id}`, coach(), wodBody([movement(env.A.ids.exerciseFreeId!, { reps: 99 })], { title: 'Outro' }));
    expect([r.status, r.body.error.code]).toEqual([409, 'WOD_NOT_EDITABLE']);
    expect(await wodChecksum(env.admin, pub2.id)).toBe(before);
  });
  it('publicar de novo (outra chave) responde 409 WOD_NOT_EDITABLE e não muda a data de publicação', async () => {
    const r = await env.send('POST', `/v1/wods/${pub2.id}/publish`, coach(), {}, { 'idempotency-key': randomUUID() });
    expect([r.status, r.body.error.code]).toEqual([409, 'WOD_NOT_EDITABLE']);
    expect((await env.admin.query('SELECT published_at FROM wods WHERE id = $1', [pub2.id])).rows[0].published_at.toISOString()).toBe(pub2.publishedAt);
  });
  it('a mesma chave de idempotência devolve a mesma resposta, sem republicar', async () => {
    const made = await env.send('POST', '/v1/wods', coach(), wodBody([movement(env.A.ids.exerciseFreeId!)], { title: 'Idempotente' }));
    const key = { 'idempotency-key': randomUUID() };
    const one = await env.send('POST', `/v1/wods/${made.body.id}/publish`, coach(), {}, key);
    const two = await env.send('POST', `/v1/wods/${made.body.id}/publish`, coach(), {}, key);
    expect([one.status, two.status]).toEqual([200, 200]);
    expect(two.body).toEqual(one.body);
  });
  it('publicar sem a chave Idempotency-Key responde 422', async () => {
    const made = await env.send('POST', '/v1/wods', coach(), wodBody([movement(env.A.ids.exerciseFreeId!)], { title: 'Sem chave' }));
    expect((await env.send('POST', `/v1/wods/${made.body.id}/publish`, coach(), {})).status).toBe(422);
  });
  it('duplicar cria rascunho editável e o original continua igual (soma de verificação)', async () => {
    const before = await wodChecksum(env.admin, pub2.id);
    const r = await env.send('POST', `/v1/wods/${pub2.id}/duplicate`, coach());
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ state: 'draft', title: 'Segundo publicado (cópia)', publishedAt: null });
    expect(r.body.id).not.toBe(pub2.id);
    expect(r.body.blocks[0].movements[0]).toMatchObject({ reps: 15 });
    const edit = await env.send('PUT', `/v1/wods/${r.body.id}`, coach(), wodBody([movement(env.A.ids.exerciseFreeId!, { reps: 30 })], { title: 'Copiado e editado' }));
    expect([edit.status, edit.body.title]).toEqual([200, 'Copiado e editado']);
    expect(await wodChecksum(env.admin, pub2.id)).toBe(before);
  });
  it('o título da cópia cabe em 80 caracteres e termina em " (cópia)"', async () => {
    const made = await env.send('POST', '/v1/wods', coach(), wodBody([movement(env.A.ids.exerciseFreeId!)], { title: 'T'.repeat(80) }));
    const r = await env.send('POST', `/v1/wods/${made.body.id}/duplicate`, coach());
    expect(r.body.title).toHaveLength(80);
    expect(r.body.title.endsWith(' (cópia)')).toBe(true);
  });
  it('a lista filtra por estado e o rascunho aparece só como rascunho', async () => {
    const r = await env.get('/v1/wods?state=published&limit=100', coach());
    expect(r.status).toBe(200);
    expect(r.body.items.every((i: any) => i.state === 'published')).toBe(true);
    expect(r.body.items.map((i: any) => i.id)).toContain(pub2.id);
  });
});
