/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-015, critério 10: o pedido de PDF acontece dentro da transação da aprovação; se falhar, a aprovação é desfeita.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PDF_REQUESTER, type PdfRequestPort } from '../../../src/modules/weeks/index.js';
import { Db } from '../../../src/platform/db/index.js';
import { buildWeeksWorld, type WeeksWorld } from '../harness.js';
import { approve, auditCount, draftWeek, freeExercises, newVersion, stateOf } from './support.js';

let w: WeeksWorld;
let ex: string[];
let port: PdfRequestPort;
beforeAll(async () => {
  w = await buildWeeksWorld('approvepdf');
  ex = await freeExercises(w);
  port = w.ai.app.get<PdfRequestPort>(PDF_REQUESTER);
});
afterAll(async () => { vi.restoreAllMocks(); await w?.close(); });

describe('PdfRequestPort', () => {
  it('é chamada uma vez, dentro da transação (a linha ainda não é visível a outra conexão), com equipe, versão e pedido', async () => {
    const { versionId } = await draftWeek(w, { start: '2029-03-05', items: [{ exerciseId: ex[0]! }] });
    const db = w.ai.app.get(Db);
    const seen: any[] = [];
    const spy = vi.spyOn(port, 'requestWeekPdf').mockImplementation(async (tx, input) => {
      const inside = await tx.$queryRaw<{ state: string }[]>`SELECT state FROM week_versions WHERE id = ${input.versionId}::uuid`;
      seen.push({ input, hasTx: db.hasTransaction(), inside: inside[0]?.state, outside: (await stateOf(w, input.versionId)).state });
    });
    const r = await approve(w, versionId);
    expect(r.status, r.text).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(seen[0]).toMatchObject({ hasTx: true, inside: 'published', outside: 'draft' }); // dentro: já publicada; fora: ainda não confirmada
    expect(seen[0].input).toMatchObject({ tenantId: w.A.tenantId, versionId });
    expect(typeof seen[0].input.requestId).toBe('string');
    expect((await stateOf(w, versionId)).state).toBe('published');
    spy.mockRestore();
  });

  it('se o pedido falha, a aprovação é desfeita: versão intacta, anterior ainda publicada, sem auditoria', async () => {
    const { versionId } = await draftWeek(w, { start: '2029-04-02', items: [{ exerciseId: ex[0]! }] });
    expect((await approve(w, versionId)).status).toBe(200);
    const copy = await newVersion(w, versionId);
    vi.spyOn(port, 'requestWeekPdf').mockRejectedValue(new Error('falha de teste'));
    const r = await approve(w, copy.body.versionId);
    expect(r.status).toBe(500);
    expect(await stateOf(w, copy.body.versionId)).toMatchObject({ state: 'draft', approved_by: null, published_at: null, change_summary: null });
    expect((await stateOf(w, versionId)).state).toBe('published'); // o UPDATE que arquivou a anterior também foi desfeito
    expect(await auditCount(w, 'week.approve', copy.body.versionId)).toBe(0);
    vi.restoreAllMocks();
  });

  it('pdfStatus da resposta vem do provedor: sem declarar, none; um provedor real devolve pending', async () => {
    const { versionId } = await draftWeek(w, { start: '2029-05-07', items: [{ exerciseId: ex[0]! }] });
    Object.assign(port, { statusAfterRequest: 'pending' });
    try {
      const r = await approve(w, versionId);
      expect(r.body.pdfStatus).toBe('pending');
    } finally {
      Object.assign(port, { statusAfterRequest: 'none' });
    }
  });
});
