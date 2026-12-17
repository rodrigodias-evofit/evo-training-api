// HIST-ET-017, critério 16 (RF-7.9): `delivered_at` só com o PDF ready e com resumo de mudanças.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PdfPayloadRegistry } from '../../src/modules/pdf/app/payload-registry.js';
import { stateOf } from '../weeks/approve/support.js';
import { approvedWeek, artifactRow, buildPdfWorld, insertArtifact, publishedNoApprove, runJob, type PdfWorld } from './support.js';

let w: PdfWorld;
beforeAll(async () => { w = await buildPdfWorld('pdfdeliv'); });
afterAll(async () => { await w?.close(); });

describe('entrega ao aluno', () => {
  it('a aprovação não marca a entrega; o PDF ready marca, uma vez só', async () => {
    const { versionId, artifactId } = await approvedWeek(w, '2036-01-07');
    expect((await stateOf(w, versionId)).delivered_at).toBeNull();
    w.fake.setScenario('ok');
    await runJob(w, artifactId);
    const first = (await stateOf(w, versionId)).delivered_at;
    expect(first).not.toBeNull();
    const provider = w.ai.app.get(PdfPayloadRegistry).get('week');
    await w.ai.db.asTenant(w.A.tenantId, () => w.ai.db.transaction(() => provider.onReady({ tenantId: w.A.tenantId, artifactId })));
    expect((await stateOf(w, versionId)).delivered_at).toEqual(first); // não regrava
  });

  it('versão sem change_summary (forçada em teste): o PDF fica ready e a entrega continua nula', async () => {
    const { versionId } = await publishedNoApprove(w, '2036-01-14'); // resumo nulo
    expect((await stateOf(w, versionId)).change_summary).toBeNull();
    const id = await insertArtifact(w, versionId, 'pending');
    w.fake.setScenario('ok');
    await runJob(w, id);
    expect((await artifactRow(w, id)).status).toBe('ready');
    expect((await stateOf(w, versionId)).delivered_at).toBeNull();
  });

  it('qa_failed e failed não entregam, mesmo com resumo', async () => {
    for (const [i, scenario] of (['qa_failed', 'failed'] as const).entries()) {
      const { versionId } = await publishedNoApprove(w, `2036-01-${21 + i * 7}`, { summary: 'Subiu: 0' });
      const id = await insertArtifact(w, versionId, 'pending');
      w.fake.setScenario(scenario);
      await runJob(w, id);
      expect((await artifactRow(w, id)).status).toBe(scenario);
      expect((await stateOf(w, versionId)).delivered_at).toBeNull();
    }
  });

  it('versão que não está publicada não recebe entrega (state = published no UPDATE)', async () => {
    const { versionId } = await publishedNoApprove(w, '2036-02-04', { summary: 'Subiu: 0' });
    await w.admin.query("UPDATE week_versions SET state = 'archived' WHERE id = $1", [versionId]);
    const id = await insertArtifact(w, versionId, 'pending');
    w.fake.setScenario('ok');
    await runJob(w, id);
    expect((await artifactRow(w, id)).status).toBe('ready');
    expect((await stateOf(w, versionId)).delivered_at).toBeNull();
    vi.restoreAllMocks();
  });
});
