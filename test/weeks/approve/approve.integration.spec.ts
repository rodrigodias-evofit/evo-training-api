/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-015, critérios 1 e 2: aprovar publica e arquiva a anterior; recusa na ordem do contrato, sem mudar nada no banco.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { approveResponseSchema } from '../../../src/modules/weeks/api/approve.dto.js';
import { buildWeeksWorld, type WeeksWorld } from '../harness.js';
import { approve, auditCount, draftWeek, freeExercises, newVersion, stateOf, putTree } from './support.js';

let w: WeeksWorld;
let ex: string[];
beforeAll(async () => {
  w = await buildWeeksWorld('approveint');
  ex = await freeExercises(w);
});
afterAll(async () => { await w?.close(); });

const SUMMARY = /^Subiu: \d+ · Desceu: \d+ · Trocado: \d+ · Adicionado: \d+ · Removido: \d+(\n.+){0,5}$/;

describe('rota 56: aprovar', () => {
  it('com tudo certo: publica, grava aprovador, datas, resumo e avisos; auditoria week.approve uma vez; o aluno ainda não tem entrega (delivered_at nulo)', async () => {
    const { versionId } = await draftWeek(w, { start: '2027-05-03', items: [{ exerciseId: ex[0]! }, { exerciseId: ex[1]! }], state: 'in_review' });
    const r = await approve(w, versionId);
    expect(r.status, r.text).toBe(200);
    expect(() => approveResponseSchema.parse(r.body)).not.toThrow();
    expect(r.body).toMatchObject({ versionId, state: 'published', pdfStatus: 'pending', warningsAck: [], versionNo: 1 });
    const s = await stateOf(w, versionId);
    expect(s).toMatchObject({ state: 'published', approved_by: w.A.coachId, warnings_ack: [], revision: 2 });
    expect(s.approved_at).not.toBeNull();
    expect(s.published_at).not.toBeNull();
    expect(s.delivered_at).toBeNull();
    expect(s.change_summary).toMatch(SUMMARY);
    expect(s.change_summary.length).toBeGreaterThan(20); // resumo nunca vazio
    expect(r.body.changeSummary).toBe(s.change_summary);
    expect(await auditCount(w, 'week.approve', versionId)).toBe(1);
    const meta = (await w.admin.query("SELECT meta FROM audit_log WHERE action = 'week.approve' AND object_id = $1", [versionId])).rows[0].meta;
    expect(meta).toEqual({ versionNo: 1 });
  });

  it('republicação: a versão anterior da semana vira archived e só a nova fica published; o resumo compara com a versão anterior da semana', async () => {
    const { versionId: v1 } = await draftWeek(w, { start: '2027-06-07', items: [{ exerciseId: ex[0]! }, { exerciseId: ex[1]! }] });
    expect((await approve(w, v1)).status).toBe(200);
    const nv = await newVersion(w, v1);
    expect(nv.status, nv.text).toBe(201);
    // troca o segundo exercício e acrescenta um terceiro na cópia
    await putTree(w, w.A, nv.body.versionId, [{ exerciseId: ex[0]! }, { exerciseId: ex[2]! }, { exerciseId: ex[3]! }]);
    const r = await approve(w, nv.body.versionId);
    expect(r.status, r.text).toBe(200);
    expect((await stateOf(w, v1)).state).toBe('archived');
    expect((await stateOf(w, nv.body.versionId)).state).toBe('published');
    const n = await w.admin.query("SELECT count(*)::int AS n FROM week_versions WHERE week_id = (SELECT week_id FROM week_versions WHERE id = $1) AND state = 'published'", [v1]);
    expect(n.rows[0].n).toBe(1);
    expect(r.body.changeSummary).toMatch(/^Subiu: 0 · Desceu: 0 · Trocado: 1 · Adicionado: 1 · Removido: 0\n/);
    expect(r.body.changeSummary).toContain('Dia 3: Exercicio Exemplo ex_a_03 (adicionado)');
  });

  it('recusa na ordem: violação dura, depois mudança pendente, depois aviso sem confirmação; nada muda em cada caso', async () => {
    const { versionId } = await draftWeek(w, {
      start: '2027-07-05',
      items: [
        { exerciseId: ex[0]!, loadKind: 'pct_1rm', loadValue: 70 }, // R08: sem marca de 1RM
        { exerciseId: ex[1]!, origin: 'ai', loadKind: 'rpe', loadValue: 7, change: { field: 'rpe', from: 6, to: 7, state: 'pending' } }, // R12
        { exerciseId: ex[2]!, blockKind: 'strength' }, // W05
      ],
    });
    const before = await stateOf(w, versionId);
    const audits = Number((await w.admin.query("SELECT count(*) AS n FROM audit_log WHERE action = 'week.approve'")).rows[0].n);

    const hard = await approve(w, versionId, { confirmedWarnings: ['W05'], restrictionConfirmed: true });
    expect(hard.status).toBe(422);
    expect(hard.body.error.code).toBe('WEEK_RULE_VIOLATION');
    const violations = hard.body.error.details[0].violations as any[];
    expect(violations.map((v) => v.rule)).toEqual(['R08']); // R12 não entra na lista da violação dura
    expect(violations[0]).toMatchObject({ rule: 'R08', code: 'NO_ONE_RM_FOR_PERCENT', severity: 'error', exerciseName: 'Exercicio Exemplo ex_a_00' });

    await putTree(w, w.A, versionId, [
      { exerciseId: ex[1]!, origin: 'ai', loadKind: 'rpe', loadValue: 7, change: { field: 'rpe', from: 6, to: 7, state: 'pending' } },
      { exerciseId: ex[2]!, blockKind: 'strength' },
    ]);
    const pend = await approve(w, versionId, { confirmedWarnings: ['W05'], restrictionConfirmed: true });
    expect(pend.status).toBe(422);
    expect(pend.body.error.code).toBe('WEEK_PENDING_CHANGES');
    expect(pend.body.error.details[0].itemIds).toHaveLength(1);

    await w.admin.query("UPDATE week_items SET change_state = 'confirmed' WHERE change_state = 'pending' AND block_id IN (SELECT b.id FROM week_blocks b JOIN week_days d ON d.id = b.day_id WHERE d.version_id = $1)", [versionId]);
    const warn = await approve(w, versionId, { confirmedWarnings: [], restrictionConfirmed: true });
    expect(warn.status).toBe(422);
    expect(warn.body.error).toMatchObject({ code: 'WARNING_NOT_CONFIRMED', details: [{ codes: ['W05'] }] });

    const after = await stateOf(w, versionId);
    expect(after).toMatchObject({ state: before.state, approved_by: null, published_at: null, change_summary: null, revision: before.revision, restriction_confirmed_at: null });
    expect(Number((await w.admin.query("SELECT count(*) AS n FROM audit_log WHERE action = 'week.approve'")).rows[0].n)).toBe(audits);

    const ok = await approve(w, versionId, { confirmedWarnings: ['W05'], restrictionConfirmed: true });
    expect(ok.status, ok.text).toBe(200);
    expect(ok.body.warningsAck).toEqual(['W05']);
  });

  it('versão já publicada, arquivada ou inexistente: WEEK_NOT_EDITABLE e NOT_FOUND', async () => {
    const { versionId } = await draftWeek(w, { start: '2027-08-02', items: [{ exerciseId: ex[0]! }] });
    expect((await approve(w, versionId)).status).toBe(200);
    const again = await approve(w, versionId);
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'WEEK_NOT_EDITABLE', details: [{ state: 'published' }] });
    const ghost = await approve(w, '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b');
    expect(ghost.status).toBe(404);
  });
});
