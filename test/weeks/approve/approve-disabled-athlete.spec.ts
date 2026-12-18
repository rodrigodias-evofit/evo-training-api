/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Auditoria final da v0.7.0 (achado MEDIUM): a aprovação (rota 56) exige aluno `active`, como a criação (rota 48, HIST-ET-013 passo 1).
// Aluno desativado: 404 NOT_FOUND, a versão não muda e não nasce artefato de PDF nem trabalho `pdf.render`. Reativado, a aprovação volta a passar.
// Enviar para revisão (rota 55) continua aceito: não publica nem entrega nada ao aluno (decisão registrada no relatório da correção).
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { api } from '../../support/app.js';
import { artifactsOf, buildPdfWorld, type PdfWorld } from '../../pdf/support.js';
import { idem } from '../harness.js';
import { approve, auditCount, draftWeek, stateOf } from './support.js';

let w: PdfWorld;
beforeAll(async () => { w = await buildPdfWorld('apprdisabled'); });
afterAll(async () => { await w?.close(); });
afterEach(async () => { await setStatus('active'); });

const setStatus = (status: 'active' | 'disabled') => w.admin.query('UPDATE users SET status = $2 WHERE id = $1', [w.A.athleteId, status]);
const renderJobs = async (): Promise<number> => Number((await w.admin.query("SELECT count(*) AS n FROM pgboss.job WHERE name = 'pdf.render'")).rows[0].n);

describe('aprovação com aluno desativado', () => {
  it('aluno disabled: 404 NOT_FOUND, sem aprovação, sem pdf_artifacts e sem trabalho pdf.render; reativado, aprova', async () => {
    const { versionId } = await draftWeek(w, { start: '2038-01-04', items: [{ exerciseId: w.ex[0]! }, { exerciseId: w.ex[1]! }] });
    const jobsBefore = await renderJobs();
    await setStatus('disabled');

    const r = await approve(w, versionId);
    expect([r.status, r.body?.error?.code]).toEqual([404, 'NOT_FOUND']);
    expect(await stateOf(w, versionId)).toMatchObject({ state: 'draft', approved_by: null, approved_at: null, published_at: null });
    expect(await artifactsOf(w, versionId)).toHaveLength(0);
    expect(await renderJobs()).toBe(jobsBefore);
    expect(await auditCount(w, 'week.approve', versionId)).toBe(0);

    await setStatus('active');
    const ok = await approve(w, versionId);
    expect(ok.status, ok.text).toBe(200);
    expect(await stateOf(w, versionId)).toMatchObject({ state: 'published', approved_by: w.A.coachId });
    expect(await artifactsOf(w, versionId)).toHaveLength(1);
    expect(await renderJobs()).toBe(jobsBefore + 1);
  });

  it('enviar para revisão continua aceito com o aluno disabled (não publica nada)', async () => {
    const { versionId } = await draftWeek(w, { start: '2038-01-11', items: [{ exerciseId: w.ex[0]! }] });
    await setStatus('disabled');
    const r = await api<any>(w.ai.app, 'POST', `/v1/week-versions/${versionId}/submit`, { token: w.A.tokens.coach, body: {}, headers: idem() });
    expect(r.status, r.text).toBe(200);
    expect((await stateOf(w, versionId)).state).toBe('in_review');
    expect(await artifactsOf(w, versionId)).toHaveLength(0);
  });
});
