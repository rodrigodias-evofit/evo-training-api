// HIST-ET-017, critérios 4 a 7 e 13 (varredor): o trabalho `pdf.render` acerta o artefato sem repetir arquivo nem chamada.
import { createHash } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_ATTEMPTS } from '../../src/modules/pdf/app/pdf-render.job.js';
import { FAKE_PDF_BYTES } from '../../src/modules/pdf/infra/fake-pdf.client.js';
import { PdfTransientError } from '../../src/modules/pdf/infra/pdf.client.js';
import { SweepRunner } from '../../src/platform/queue/index.js';
import { pdfKey } from '../../src/platform/storage/index.js';
import { stateOf } from '../weeks/approve/support.js';
import { approvedWeek, artifactRow, buildPdfWorld, insertArtifact, jobsFor, publishedNoApprove, runJob, type PdfWorld } from './support.js';

let w: PdfWorld;
beforeAll(async () => { w = await buildPdfWorld('pdfjob'); });
afterAll(async () => { await w?.close(); });
beforeEach(async () => {
  w.fake.setScenario('ok');
  w.fake.calls.length = 0;
  await w.admin.query("DELETE FROM pgboss.job WHERE name = 'pdf.render'"); // cada teste decide quais trabalhos existem
});
afterEach(() => { vi.restoreAllMocks(); });

describe('fila: aprovar e tratar o trabalho', () => {
  it('ok: o trabalho da fila deixa o artefato ready com arquivo, SHA-256, tamanho, páginas, relatório e entrega; a semana continua publicada', async () => {
    const { versionId, artifactId } = await approvedWeek(w, '2031-01-06');
    expect(await jobsFor(w, artifactId)).toBe(1);
    expect((await artifactRow(w, artifactId)).status).toBe('pending');
    expect((await stateOf(w, versionId)).delivered_at).toBeNull(); // a entrega não acontece na aprovação

    const r = await w.boss.drain('pdf.render');
    expect(r).toEqual({ processed: 1, failed: 0 });

    const a = await artifactRow(w, artifactId);
    expect(a).toMatchObject({ status: 'ready', kind: 'week', week_version_id: versionId, attempt: 1, failure_code: null, bytes: FAKE_PDF_BYTES.length });
    expect(a.file_name).toMatch(/^[A-Za-z0-9_]+_Sem_2\.pdf$/);
    expect(a.storage_key).toBe(pdfKey(w.A.tenantId, artifactId));
    expect((a.sha256 as Buffer).toString('hex')).toBe(createHash('sha256').update(FAKE_PDF_BYTES).digest('hex'));
    expect(a.pages).toBe(a.qa.pages);
    expect(a.qa.ok).toBe(true);
    expect(a.generated_at).not.toBeNull();
    expect(await w.store.exists(a.storage_key)).toBe(true);
    expect((await w.store.get(a.storage_key)).equals(FAKE_PDF_BYTES)).toBe(true);
    const v = await stateOf(w, versionId);
    expect(v.state).toBe('published');
    expect(v.delivered_at).not.toBeNull();
    expect(w.fake.calls).toHaveLength(1);
    expect(w.fake.calls[0]!.kind).toBe('week');
  });

  it('semana de 6 dias: o corpo espera 10 páginas (capa, índice, 6 dias, referência e acompanhamento) e o relatório do serviço as confirma', async () => {
    const { artifactId } = await approvedWeek(w, '2031-04-14', [0, 1, 2, 3, 4, 5].map((i) => ({ exerciseId: w.ex[i]! })));
    await runJob(w, artifactId);
    const a = await artifactRow(w, artifactId);
    expect(a).toMatchObject({ status: 'ready', pages: 10 });
    expect(a.qa.pages).toBe(10);
  });

  it('qa_failed: guarda o relatório, não grava arquivo, não entrega, não tenta de novo e a semana continua publicada', async () => {
    w.fake.setScenario('qa_failed');
    const { versionId, artifactId } = await approvedWeek(w, '2031-01-13');
    const r = await w.boss.drain('pdf.render');
    expect(r).toEqual({ processed: 1, failed: 0 });
    const a = await artifactRow(w, artifactId);
    expect(a).toMatchObject({ status: 'qa_failed', failure_code: 'PDF_QA_FAILED', storage_key: null, sha256: null, bytes: null, pages: null, attempt: 1 });
    expect(a.qa.problems[0]).toMatchObject({ code: 'LINES_OVER_LIMIT', page: 3 });
    expect(await w.store.exists(pdfKey(w.A.tenantId, artifactId))).toBe(false);
    const v = await stateOf(w, versionId);
    expect(v).toMatchObject({ state: 'published', delivered_at: null });
    expect(w.fake.calls).toHaveLength(1); // nenhuma nova tentativa em falha determinística
    await runJob(w, artifactId); // nem se o trabalho chegar de novo
    expect(w.fake.calls).toHaveLength(1);
  });

  it('erro permanente (422): failed direto, sem nova tentativa, semana publicada', async () => {
    w.fake.setScenario('failed');
    const { versionId, artifactId } = await approvedWeek(w, '2031-01-20');
    await expect(runJob(w, artifactId)).resolves.toBeUndefined(); // não lança: a fila não repete
    expect(await artifactRow(w, artifactId)).toMatchObject({ status: 'failed', failure_code: 'PDF_RENDER_FAILED', attempt: 1, storage_key: null });
    expect(await stateOf(w, versionId)).toMatchObject({ state: 'published', delivered_at: null });
    expect(w.fake.calls).toHaveLength(1);
  });
});

describe('erro transitório e tentativas', () => {
  it('transitório nas 3 execuções: as duas primeiras lançam para a fila repetir; a terceira grava failed/PDF_RENDER_FAILED; a semana continua publicada', async () => {
    const { versionId, artifactId } = await approvedWeek(w, '2031-01-27');
    vi.spyOn(w.fake, 'render').mockRejectedValue(new PdfTransientError('503 BUSY'));
    await expect(runJob(w, artifactId)).rejects.toThrow('503 BUSY');
    expect(await artifactRow(w, artifactId)).toMatchObject({ status: 'rendering', attempt: 1, failure_code: null });
    await expect(runJob(w, artifactId)).rejects.toThrow('503 BUSY');
    expect(await artifactRow(w, artifactId)).toMatchObject({ status: 'rendering', attempt: 2 });
    await expect(runJob(w, artifactId)).resolves.toBeUndefined(); // última execução: não lança, fecha o artefato
    expect(MAX_ATTEMPTS).toBe(3);
    expect(await artifactRow(w, artifactId)).toMatchObject({ status: 'failed', failure_code: 'PDF_RENDER_FAILED', attempt: 3 });
    expect(await stateOf(w, versionId)).toMatchObject({ state: 'published', delivered_at: null });
    await runJob(w, artifactId); // depois de failed, trabalho atrasado não chama o serviço
    expect(w.fake.render).toHaveBeenCalledTimes(3);
  });

  it('transitório só nas 2 primeiras: a terceira execução deixa ready e entrega', async () => {
    w.fake.setScenario('transient');
    const { versionId, artifactId } = await approvedWeek(w, '2031-02-03');
    await expect(runJob(w, artifactId)).rejects.toThrow();
    await expect(runJob(w, artifactId)).rejects.toThrow();
    await runJob(w, artifactId);
    expect(await artifactRow(w, artifactId)).toMatchObject({ status: 'ready', attempt: 3 });
    expect((await stateOf(w, versionId)).delivered_at).not.toBeNull();
    expect(w.fake.calls).toHaveLength(3);
  });

  it('a fila do pg-boss repete com espera crescente: depois do erro transitório o trabalho fica em retry (não em failed)', async () => {
    const { artifactId } = await approvedWeek(w, '2031-02-10');
    vi.spyOn(w.fake, 'render').mockRejectedValue(new PdfTransientError('timeout'));
    const r = await w.boss.drain('pdf.render');
    expect(r.failed).toBe(1);
    const job = (await w.admin.query("SELECT state, retry_count, retry_limit, retry_delay, retry_backoff FROM pgboss.job WHERE name = 'pdf.render' AND data->>'objectId' = $1", [artifactId])).rows[0];
    expect(job).toMatchObject({ state: 'retry', retry_count: 0, retry_limit: 2, retry_backoff: true });
    expect(Number(job.retry_delay)).toBeGreaterThanOrEqual(1); // espera mínima de 1 s entre tentativas (L-109): o serviço recusa o mesmo par (pedido, segundo)
  });

  it('falha ao guardar o arquivo é tratada como transitória e não deixa ready sem arquivo', async () => {
    const { artifactId } = await approvedWeek(w, '2031-02-17');
    vi.spyOn(w.store, 'put').mockRejectedValue(new Error('disco cheio'));
    await expect(runJob(w, artifactId)).rejects.toThrow('disco cheio');
    expect(await artifactRow(w, artifactId)).toMatchObject({ status: 'rendering', storage_key: null });
  });
});

describe('idempotência', () => {
  it('rodar o trabalho duas vezes para o artefato ready não grava segundo arquivo nem chama o serviço de novo', async () => {
    const { versionId, artifactId } = await approvedWeek(w, '2031-02-24');
    await runJob(w, artifactId);
    const first = await artifactRow(w, artifactId);
    const put = vi.spyOn(w.store, 'put');
    await runJob(w, artifactId);
    await runJob(w, artifactId);
    expect(w.fake.calls).toHaveLength(1);
    expect(put).not.toHaveBeenCalled();
    const again = await artifactRow(w, artifactId);
    expect(again.generated_at).toEqual(first.generated_at);
    expect(again.attempt).toBe(1);
    expect(await artifactRow(w, artifactId)).toMatchObject({ status: 'ready' });
    expect((await stateOf(w, versionId)).delivered_at).not.toBeNull();
  });

  it('dois trabalhadores ao mesmo tempo: um só acerto (ready uma vez, um arquivo, entrega uma vez)', async () => {
    const { versionId, artifactId } = await approvedWeek(w, '2031-03-03');
    await Promise.all([runJob(w, artifactId), runJob(w, artifactId)]);
    const a = await artifactRow(w, artifactId);
    expect(a.status).toBe('ready');
    expect(await w.store.exists(pdfKey(w.A.tenantId, artifactId))).toBe(true);
    const delivered = (await stateOf(w, versionId)).delivered_at;
    expect(delivered).not.toBeNull();
    await runJob(w, artifactId);
    expect((await stateOf(w, versionId)).delivered_at).toEqual(delivered);
  });

  it('trabalho de artefato que não existe mais: não faz nada e não lança', async () => {
    await expect(runJob(w, '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b')).resolves.toBeUndefined();
    expect(w.fake.calls).toHaveLength(0);
  });

  it('o trabalho de uma equipe não acerta o artefato de outra (RLS)', async () => {
    const { artifactId } = await approvedWeek(w, '2031-03-10');
    await runJob(w, artifactId, w.B); // equipe errada no contexto: o artefato não é visível
    expect((await artifactRow(w, artifactId)).status).toBe('pending');
    expect(w.fake.calls).toHaveLength(0);
  });

  it('semana sem dia com bloco: o corpo não existe, o artefato vira failed sem chamar o serviço', async () => {
    const { versionId } = await publishedNoApprove(w, '2031-03-17', { summary: 'x', items: [] });
    const id = await insertArtifact(w, versionId, 'pending');
    await expect(runJob(w, id)).resolves.toBeUndefined();
    expect(await artifactRow(w, id)).toMatchObject({ status: 'failed', failure_code: 'PDF_RENDER_FAILED' });
    expect(w.fake.calls).toHaveLength(0);
  });
});

describe('varredor pdf.artifacts', () => {
  it('pending há mais de 5 minutos com attempt 2: reenfileira sem criar outro artefato; attempt 3: marca failed/PDF_RENDER_FAILED; artefato recente fica quieto', async () => {
    const { versionId } = await publishedNoApprove(w, '2031-03-24', { summary: 'x' });
    const { versionId: v2 } = await publishedNoApprove(w, '2031-03-31', { summary: 'x' });
    const { versionId: v3 } = await publishedNoApprove(w, '2031-04-07', { summary: 'x' });
    // O gatilho de `updated_at` só age em UPDATE: no INSERT a data velha vale.
    const mk = (ver: string, attempt: number, ageMin: number) => insertArtifact(w, ver, 'rendering', { attempt, updated_at: new Date(Date.now() - ageMin * 60_000) });
    const retry = await mk(versionId, 2, 10);
    const give = await mk(v2, 3, 10);
    const fresh = await mk(v3, 1, 1);
    const before = Number((await w.admin.query('SELECT count(*) AS n FROM pdf_artifacts')).rows[0].n);

    const r = await w.ai.app.get(SweepRunner).runAll();
    expect(r.failed).toBe(0);

    expect(await jobsFor(w, retry)).toBe(1);
    expect((await artifactRow(w, retry)).status).toBe('rendering');
    expect(await artifactRow(w, give)).toMatchObject({ status: 'failed', failure_code: 'PDF_RENDER_FAILED' });
    expect(await jobsFor(w, give)).toBe(0);
    expect(await jobsFor(w, fresh)).toBe(0);
    expect(Number((await w.admin.query('SELECT count(*) AS n FROM pdf_artifacts')).rows[0].n)).toBe(before); // nenhum artefato novo

    await w.ai.app.get(SweepRunner).runAll(); // o artefato reenfileirado não é repetido por mais 5 minutos
    expect(await jobsFor(w, retry)).toBe(1);
    // e o trabalho reenfileirado acerta o artefato
    expect((await w.boss.drain('pdf.render')).failed).toBe(0);
    expect((await artifactRow(w, retry)).status).toBe('ready');
  });
});
