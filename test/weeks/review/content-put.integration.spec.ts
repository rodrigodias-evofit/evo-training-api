/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-014, rota 51: troca a árvore inteira com controle de revisão. Critérios 1, 3, 4 e 7b.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contentSavedResponseSchema } from '../../../src/modules/weeks/api/content.dto.js';
import { weekVersionSchema } from '../../../src/modules/weeks/api/dto.js';
import { api } from '../../support/app.js';
import { createWeek, getVersion } from '../harness.js';
import { addExercise, auditRows, decide, bodyBlock, bodyDay, bodyItem, buildWeeksWorld, itemRows, newCase, put, seedTree, versionRow, type WeeksWorld } from './world.js';
import { randomUUID } from 'node:crypto';

let w: WeeksWorld;
let ex: string;
beforeAll(async () => {
  w = await buildWeeksWorld('rvput');
  ex = await addExercise(w);
});
afterAll(async () => { await w?.close(); });

const oneDay = (items: unknown[], kind = 'strength') => ({ days: [bodyDay(1, [bodyBlock(kind, items)])] });

describe('troca da árvore e revisão (critério 1)', () => {
  it('grava a árvore inteira, sobe a revisão em 1 e devolve a validação e a árvore gravada', async () => {
    const c = await newCase(w);
    await seedTree(w, c.versionId, [{ dayIndex: 3, blocks: [{ kind: 'core', items: [{ exerciseId: ex }] }] }]); // árvore antiga: sai inteira
    const r = await put(w, c.versionId, 1, oneDay([bodyItem(ex), bodyItem(ex, { sets: 4 })]));
    expect(r.status).toBe(200);
    expect(() => contentSavedResponseSchema.parse(r.body)).not.toThrow();
    expect(r.body.revision).toBe(2);
    expect(r.body.version.revision).toBe(2);
    expect(r.body.version.days.map((d: any) => d.dayIndex)).toEqual([1]); // o dia 3 antigo sumiu
    expect(r.body.version.days[0].blocks[0].items).toHaveLength(2);
    expect((await versionRow(w, c.versionId)).revision).toBe(2);
  });
  it('If-Match antigo: 409 REVISION_CONFLICT com a revisão atual, e nada muda', async () => {
    const c = await newCase(w);
    expect((await put(w, c.versionId, 1, oneDay([bodyItem(ex)]))).status).toBe(200);
    const before = await itemRows(w, c.versionId);
    const r = await put(w, c.versionId, 1, oneDay([bodyItem(ex), bodyItem(ex)]));
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: 'REVISION_CONFLICT', details: [{ currentRevision: 2 }] });
    expect((await versionRow(w, c.versionId)).revision).toBe(2);
    expect(await itemRows(w, c.versionId)).toEqual(before);
  });
  it('sem If-Match: 428; If-Match mal escrito: 400', async () => {
    const c = await newCase(w);
    expect((await put(w, c.versionId, null, oneDay([]))).body.error.code).toBe('PRECONDITION_REQUIRED');
    expect((await put(w, c.versionId, null, oneDay([]))).status).toBe(428);
    expect((await put(w, c.versionId, '"1"', oneDay([]))).status).toBe(400);
    expect((await put(w, c.versionId, '0', oneDay([]))).status).toBe(400);
    expect((await versionRow(w, c.versionId)).revision).toBe(1);
  });
  it('versão publicada: 409 WEEK_NOT_EDITABLE, nada muda (vale também com If-Match ausente: o estado vem antes)', async () => {
    const c = await newCase(w, { state: 'published' });
    const before = await versionRow(w, c.versionId);
    const r = await put(w, c.versionId, 1, oneDay([bodyItem(ex)]));
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('WEEK_NOT_EDITABLE');
    expect((await put(w, c.versionId, null, oneDay([]))).body.error.code).toBe('WEEK_NOT_EDITABLE');
    expect(await versionRow(w, c.versionId)).toEqual(before);
    expect(await itemRows(w, c.versionId)).toEqual([]);
  });
  it('versão in_review volta para draft ao gravar', async () => {
    const c = await newCase(w, { state: 'in_review' });
    expect((await put(w, c.versionId, 1, oneDay([bodyItem(ex)]))).status).toBe(200);
    expect(await versionRow(w, c.versionId)).toMatchObject({ state: 'draft', revision: 2 });
  });
  it('a mesma Idempotency-Key repetida devolve a resposta guardada e grava uma vez só; sem chave também funciona', async () => {
    const c = await newCase(w);
    const key = randomUUID();
    const a = await put(w, c.versionId, 1, oneDay([bodyItem(ex)]), { headers: { 'idempotency-key': key } });
    const b = await put(w, c.versionId, 1, oneDay([bodyItem(ex)]), { headers: { 'idempotency-key': key } });
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(b.body).toEqual(a.body);
    expect((await versionRow(w, c.versionId)).revision).toBe(2);
    expect((await put(w, c.versionId, 1, oneDay([bodyItem(ex)]), { headers: { 'idempotency-key': 'nao-e-uuid' } })).status).toBe(422);
  });
});

describe('item novo, marcas e exercício (critério 3)', () => {
  it('item novo ganha origin coach; campos change_* e id estranho no corpo são recusados', async () => {
    const c = await newCase(w);
    const r = await put(w, c.versionId, 1, oneDay([bodyItem(ex)]));
    expect(r.status).toBe(200);
    expect((await itemRows(w, c.versionId)).map((i) => [i.origin, i.change_state])).toEqual([['coach', null]]);
    for (const extra of [{ changeState: 'pending' }, { change_state: 'confirmed' }, { change: { field: 'rpe', from: 1, to: 2 } }, { origin: 'ai' }]) {
      const bad = await put(w, c.versionId, 2, oneDay([bodyItem(ex, extra)]));
      expect(bad.status, JSON.stringify(extra)).toBe(400);
      expect(bad.body.error.code).toBe('VALIDATION_FAILED');
    }
    expect((await versionRow(w, c.versionId)).revision).toBe(2);
  });
  it('exercício de outra equipe, que não existe ou arquivado: 422 VALIDATION_FAILED com o id', async () => {
    const c = await newCase(w);
    const foreign = await addExercise(w, { team: w.B });
    const archived = await addExercise(w, { archived: true });
    for (const id of [foreign, archived, randomUUID()]) {
      const r = await put(w, c.versionId, 1, oneDay([bodyItem(ex), bodyItem(id)]));
      expect(r.status, id).toBe(422);
      expect(r.body.error).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ exerciseId: id }] });
    }
    expect((await versionRow(w, c.versionId)).revision).toBe(1);
    expect(await itemRows(w, c.versionId)).toEqual([]);
  });
  it('id de item que não é desta versão: 422; parte maior que as partes do dia: 422; parâmetro de formato fora da faixa: 422', async () => {
    const c = await newCase(w);
    const other = await newCase(w);
    const [foreignItem] = await seedTree(w, other.versionId, [{ dayIndex: 1, blocks: [{ kind: 'core', items: [{ exerciseId: ex }] }] }]);
    const r1 = await put(w, c.versionId, 1, oneDay([bodyItem(ex, { id: foreignItem, changeKeep: true })]));
    expect(r1.status).toBe(422);
    expect(r1.body.error.details).toEqual([{ itemId: foreignItem }]);
    const r2 = await put(w, c.versionId, 1, { days: [bodyDay(1, [bodyBlock('strength', [bodyItem(ex)], { part: 2 })], { parts: 1 })] });
    expect(r2.status).toBe(422);
    const r3 = await put(w, c.versionId, 1, { days: [bodyDay(1, [bodyBlock('metcon', [bodyItem(ex)], { format: 'amrap', formatParams: { minutes: 500 } })])] });
    expect(r3.status).toBe(422);
    expect(r3.body.error.details).toEqual([{ dayIndex: 1, field: 'minutes' }]);
    expect((await versionRow(w, c.versionId)).revision).toBe(1);
  });
  it('marca pending sobrevive à edição sem mudar a carga (mesmo com changeKeep falso) e vira confirmed ao mudar a carga, com um registro week.change_decision', async () => {
    const c = await newCase(w);
    const [a, b] = await seedTree(w, c.versionId, [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [
      { exerciseId: ex, loadKind: 'pct_1rm', loadValue: 80, origin: 'ai', change: { field: 'pct_1rm', from: 78, to: 80, state: 'pending' } },
      { exerciseId: ex, loadKind: 'pct_1rm', loadValue: 70, origin: 'ai', change: { field: 'pct_1rm', from: 68, to: 70, state: 'pending' } },
    ] }] }]);
    const r = await put(w, c.versionId, 1, oneDay([
      bodyItem(ex, { id: a, loadKind: 'pct_1rm', loadValue: 80 }),            // sem mudar a carga e sem changeKeep: continua pending
      bodyItem(ex, { id: b, loadKind: 'pct_1rm', loadValue: 72 }),            // carga editada: confirmed
    ]));
    expect(r.status).toBe(200);
    const rows = await itemRows(w, c.versionId);
    expect(rows.map((i) => [i.origin, i.change_state, i.change_from, i.change_to, i.load_value])).toEqual([['ai', 'pending', 78, 80, 80], ['ai', 'confirmed', 68, 72, 72]]);
    expect(r.body.validation.pendingChangeCount).toBe(1);
    expect(r.body.validation.errors.filter((e: any) => e.rule === 'R12')).toHaveLength(1);
    expect(await auditRows(w, 'week.change_decision', c.versionId)).toEqual([{ decision: 'confirmed', count: 1 }]);
  });
  it('marca confirmed some sem changeKeep e fica com changeKeep verdadeiro', async () => {
    const c = await newCase(w);
    const [a, b] = await seedTree(w, c.versionId, [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [
      { exerciseId: ex, loadKind: 'rpe', loadValue: 7, origin: 'ai', change: { field: 'rpe', from: 6, to: 7, state: 'confirmed' } },
      { exerciseId: ex, loadKind: 'rpe', loadValue: 7, origin: 'ai', change: { field: 'rpe', from: 6, to: 7, state: 'confirmed' } },
    ] }] }]);
    await put(w, c.versionId, 1, oneDay([bodyItem(ex, { id: a, loadKind: 'rpe', loadValue: 7, changeKeep: true }), bodyItem(ex, { id: b, loadKind: 'rpe', loadValue: 7 })]));
    expect((await itemRows(w, c.versionId)).map((i) => i.change_state)).toEqual(['confirmed', null]);
  });
});

describe('violação dura não bloqueia a gravação (critério 4)', () => {
  it('14 linhas na mesma página: 200, R07 em errors e a árvore gravada', async () => {
    const c = await newCase(w);
    const r = await put(w, c.versionId, 1, oneDay(Array.from({ length: 14 }, () => bodyItem(ex)), 'accessory'));
    expect(r.status).toBe(200);
    expect(r.body.validation.ok).toBe(false);
    expect(r.body.validation.errors.map((e: any) => e.rule)).toContain('R07');
    expect(await itemRows(w, c.versionId)).toHaveLength(14);
  });
});

describe('vocabulário do corpo (critério 7b)', () => {
  it('loadKind kg, part 3 e bloco rest dão 400 VALIDATION_FAILED; skill e n_rounds passam', async () => {
    const c = await newCase(w);
    const kg = await put(w, c.versionId, 1, oneDay([bodyItem(ex, { loadKind: 'kg', loadValue: 50 })]));
    const part3 = await put(w, c.versionId, 1, { days: [bodyDay(1, [bodyBlock('strength', [bodyItem(ex)], { part: 3 })])] });
    const rest = await put(w, c.versionId, 1, oneDay([bodyItem(ex)], 'rest'));
    for (const r of [kg, part3, rest]) {
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('VALIDATION_FAILED');
    }
    const ok = await put(w, c.versionId, 1, { days: [bodyDay(1, [bodyBlock('skill', [bodyItem(ex)]), bodyBlock('metcon', [bodyItem(ex)], { format: 'n_rounds', formatParams: { rounds: 5 } })])] });
    expect(ok.status).toBe(200);
  });
  it('a rota 52 também recusa kg; item antigo gravado com kg continua legível na rota 50', async () => {
    const c = await newCase(w);
    const bad = await api<any>(w.ai.app, 'POST', `/v1/week-versions/${c.versionId}/validate`, { token: w.A.tokens.coach, body: oneDay([bodyItem(ex, { loadKind: 'kg', loadValue: 50 })]) });
    expect(bad.status).toBe(400);
    await seedTree(w, c.versionId, [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [{ exerciseId: ex, loadKind: 'kg', loadValue: 60 }] }] }]);
    const g = await getVersion(w, c.versionId, w.A.tokens.coach);
    expect(g.status).toBe(200);
    expect(() => weekVersionSchema.parse(g.body)).not.toThrow();
    expect(g.body.days[0].blocks[0].items[0].loadKind).toBe('kg');
  });
  it('passo de 0,5 no RPE e dayIndex repetido: 400', async () => {
    const c = await newCase(w);
    expect((await put(w, c.versionId, 1, oneDay([bodyItem(ex, { rpe: 7.3 })]))).status).toBe(400);
    expect((await put(w, c.versionId, 1, { days: [bodyDay(1, []), bodyDay(1, [])] })).status).toBe(400);
  });
});

describe('rota 52 sem corpo', () => {
  it('sem corpo nenhum valida a árvore gravada (200)', async () => {
    const c = await newCase(w);
    await seedTree(w, c.versionId, [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [{ exerciseId: ex }] }] }]);
    const r = await api<any>(w.ai.app, 'POST', `/v1/week-versions/${c.versionId}/validate`, { token: w.A.tokens.coach });
    expect(r.status).toBe(200);
    expect(r.body.rowsPerDay).toEqual([{ dayIndex: 1, part: 1, rows: 1, max: 13 }]);
  });
});

describe('enquanto a IA monta a semana (L-104)', () => {
  it('as rotas 51 e 54 respondem 409 WEEK_GENERATING e nada muda', async () => {
    const created = await createWeek(w, { startDate: '2061-03-06', intent: 'progredir', startedFrom: 'ai', restrictionConfirmed: true });
    expect(created.status).toBe(202); // a fila de teste não roda sozinha: o pedido de IA fica em queued
    const versionId = created.body.versionId as string;
    const before = await versionRow(w, versionId);
    const r51 = await put(w, versionId, before.revision, oneDay([bodyItem(ex)]));
    expect([r51.status, r51.body.error.code]).toEqual([409, 'WEEK_GENERATING']);
    const r54 = await decide(w, versionId, [{ itemId: randomUUID(), decision: 'confirm' }]);
    expect([r54.status, r54.body.error.code]).toEqual([409, 'WEEK_GENERATING']);
    expect(await versionRow(w, versionId)).toEqual(before);
    expect((await api<any>(w.ai.app, 'POST', `/v1/week-versions/${versionId}/validate`, { token: w.A.tokens.coach })).status).toBe(200); // ler continua permitido
  });
});
