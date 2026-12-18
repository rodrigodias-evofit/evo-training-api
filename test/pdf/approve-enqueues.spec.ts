/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-017, critério 3: aprovar cria o artefato `pending` e o trabalho `pdf.render` na MESMA transação; se enfileirar falha, a aprovação é desfeita.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { approve, draftWeek, stateOf } from '../weeks/approve/support.js';
import { artifactsOf, buildPdfWorld, jobsFor, type PdfWorld } from './support.js';

let w: PdfWorld;
beforeAll(async () => { w = await buildPdfWorld('pdfenq'); });
afterAll(async () => { await w?.close(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('aprovação e fila', () => {
  it('cria o artefato pending e um trabalho cujo objectId é o id do artefato; a rota 56 responde pdfStatus pending', async () => {
    const { versionId } = await draftWeek(w, { start: '2032-01-05', items: [{ exerciseId: w.ex[0]! }] });
    const r = await approve(w, versionId);
    expect(r.status, r.text).toBe(200);
    expect(r.body.pdfStatus).toBe('pending');
    const rows = await artifactsOf(w, versionId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'week', status: 'pending', attempt: 0, tenant_id: w.A.tenantId, storage_key: null });
    expect(await jobsFor(w, rows[0].id)).toBe(1);
    const data = (await w.admin.query("SELECT data FROM pgboss.job WHERE name = 'pdf.render' AND data->>'objectId' = $1", [rows[0].id])).rows[0].data;
    expect(Object.keys(data).sort()).toEqual(['objectId', 'requestId', 'tenantId']);
    expect(data.tenantId).toBe(w.A.tenantId);
  });

  it('o artefato e o trabalho nascem na transação da aprovação: nenhum dos dois é visível a outra conexão antes do commit', async () => {
    const { versionId } = await draftWeek(w, { start: '2032-01-12', items: [{ exerciseId: w.ex[0]! }] });
    const requester = (await import('../../src/modules/pdf/app/pdf-requester.js')).PdfRequester;
    const spy = vi.spyOn(w.ai.app.get(requester), 'create');
    const seen: any[] = [];
    const real = spy.getMockImplementation();
    spy.mockImplementation(async function (this: unknown, tx, i) {
      const id = await (real ?? requester.prototype.create).call(this, tx, i);
      seen.push({
        outsideArtifact: (await artifactsOf(w, versionId)).length,
        outsideJobs: await jobsFor(w, id),
        insideJobs: Number((await tx.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM pgboss.job WHERE name = 'pdf.render' AND data->>'objectId' = ${id}`)[0]!.n),
      });
      return id;
    });
    // a aprovação chama requestWeekPdf, que chama create
    const r = await approve(w, versionId);
    expect(r.status, r.text).toBe(200);
    expect(seen).toEqual([{ outsideArtifact: 0, outsideJobs: 0, insideJobs: 1 }]);
  });

  it('falha ao enfileirar desfaz a aprovação: versão intacta, nenhum artefato, nenhum trabalho', async () => {
    const { versionId } = await draftWeek(w, { start: '2032-01-19', items: [{ exerciseId: w.ex[0]! }] });
    const before = Number((await w.admin.query("SELECT count(*) AS n FROM pgboss.job WHERE name = 'pdf.render'")).rows[0].n);
    vi.spyOn(w.boss.boss, 'send').mockResolvedValueOnce(null); // a fila recusa o trabalho
    const r = await approve(w, versionId);
    expect(r.status).toBe(500);
    expect(await stateOf(w, versionId)).toMatchObject({ state: 'draft', approved_by: null, published_at: null });
    expect(await artifactsOf(w, versionId)).toHaveLength(0);
    expect(Number((await w.admin.query("SELECT count(*) AS n FROM pgboss.job WHERE name = 'pdf.render'")).rows[0].n)).toBe(before);
  });
});
