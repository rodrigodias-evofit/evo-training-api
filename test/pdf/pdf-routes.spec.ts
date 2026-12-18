/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-017, critérios 13 e 14: rotas 59 e 60.
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PdfRoutes } from '../../src/modules/pdf/app/pdf-routes.js';
import { pdfMetaSchema, pdfProblemSchema, requestPdfResponseSchema } from '../../src/modules/pdf/api/dto.js';
import { FAKE_PDF_BYTES } from '../../src/modules/pdf/infra/fake-pdf.client.js';
import { IdempotencyInterceptor } from '../../src/platform/idempotency/index.js';
import { pdfKey } from '../../src/platform/storage/index.js';
import { api, baseUrl } from '../support/app.js';
import type { TeamSeed } from '../support/seed-full.js';
import { idem } from '../weeks/harness.js';
import { artifactsOf, buildPdfWorld, customWeek, getPdf, insertArtifact, jobsFor, publishedNoApprove, requestPdf, runJob, type PdfWorld } from './support.js';

let w: PdfWorld;
let seq = 0;
const date = () => new Date(Date.UTC(2037, 0, 1 + 7 * seq++)).toISOString().slice(0, 10);
beforeAll(async () => { w = await buildPdfWorld('pdfroutes'); });
afterAll(async () => { await w?.close(); });
afterEach(() => { vi.restoreAllMocks(); });

const coach = () => w.A.tokens.coach;
const athlete = () => w.A.tokens.athlete;
const published = (summary = 'Subiu: 0') => publishedNoApprove(w, date(), { summary });

/** Aluno novo da equipe A sem vínculo com o treinador, com semana publicada. */
async function unlinkedWeek(): Promise<{ versionId: string }> {
  const id = randomUUID();
  await w.admin.query(`INSERT INTO users (id, tenant_id, email, name, password_hash, is_athlete, birth_date) VALUES ($1, $2, $3, 'Aluno Sem Vinculo', 'x', true, '1990-01-01')`, [id, w.A.tenantId, `${id}@exemplo.test`]);
  const t: TeamSeed = { ...w.A, athleteId: id };
  return customWeek(w, date(), [{ dayIndex: 1, blocks: [{ kind: 'core', items: [{ ex: w.ex[0]! }] }] }], { t });
}
const qa = (code: string, page: number | null = 3) => ({ ok: false, pages: 6, links: { expected: 0, actual: 0, with_entities: 0 }, slack: [], movement_lines: [], theme: { accent_hex: '#111111', fallback: false, text_on_accent: 5, accent_on_background: 5 }, problems: [{ code, page, detail: '17 linhas; o máximo é 13' }] });
/** Gera um PDF pronto de verdade (arquivo no armazenamento, SHA-256 e nome) para a versão. */
async function readyArtifact(versionId: string, fileName = 'Aluno_Exemplo_Sem_3.pdf'): Promise<string> {
  const id = randomUUID();
  const key = pdfKey(w.A.tenantId, id);
  await w.store.put(key, FAKE_PDF_BYTES, { contentType: 'application/pdf' });
  await insertArtifact(w, versionId, 'ready', { id, storage_key: key, file_name: fileName, sha256: createHash('sha256').update(FAKE_PDF_BYTES).digest(), bytes: FAKE_PDF_BYTES.length, pages: 6, qa: JSON.stringify(qa('X')), generated_at: new Date() });
  return id;
}

describe('rota 59: pedir o PDF', () => {
  it('versão publicada: 202, artefato pending e um trabalho na fila; o corpo bate com o contrato', async () => {
    const { versionId } = await published();
    const r = await requestPdf(w, versionId, coach());
    expect(r.status, r.text).toBe(202);
    expect(() => requestPdfResponseSchema.parse(r.body)).not.toThrow();
    expect(r.body.status).toBe('pending');
    const rows = await artifactsOf(w, versionId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: r.body.artifactId, status: 'pending', kind: 'week' });
    expect(await jobsFor(w, r.body.artifactId)).toBe(1);
  });

  it('chamar de novo enquanto pending (ou rendering) devolve o mesmo artefato, sem criar outro nem outro trabalho', async () => {
    const { versionId } = await published();
    const a = await requestPdf(w, versionId, coach());
    const b = await requestPdf(w, versionId, coach()); // outra Idempotency-Key
    expect(b.status).toBe(202);
    expect(b.body).toEqual(a.body);
    await w.admin.query("UPDATE pdf_artifacts SET status = 'rendering' WHERE id = $1", [a.body.artifactId]);
    const c = await requestPdf(w, versionId, coach());
    expect(c.body).toEqual({ artifactId: a.body.artifactId, status: 'rendering' });
    expect(await artifactsOf(w, versionId)).toHaveLength(1);
    expect(await jobsFor(w, a.body.artifactId)).toBe(1);
  });

  it('chave retomada depois de uma queda (efeito gravado, done não): a repetição 61 s depois devolve o mesmo artefato, sem renderizar de novo', async () => {
    const { versionId } = await published();
    const key = randomUUID();
    vi.spyOn(IdempotencyInterceptor.prototype as unknown as { complete: () => Promise<unknown> }, 'complete').mockRejectedValueOnce(new Error('queda simulada'));
    expect((await requestPdf(w, versionId, coach(), { 'idempotency-key': key })).status).toBe(500);
    const [first] = await artifactsOf(w, versionId);
    await w.admin.query("UPDATE pdf_artifacts SET status = 'failed', failure_code = 'PDF_RENDER_FAILED' WHERE id = $1", [first.id]); // terminou: um pedido novo criaria outro
    await w.admin.query(`UPDATE idempotency_keys SET created_at = now() - interval '61 seconds' WHERE key = $1`, [key]);
    const again = await requestPdf(w, versionId, coach(), { 'idempotency-key': key });
    expect(again.status).toBe(202);
    expect(again.body).toEqual({ artifactId: first.id, status: 'pending' });
    expect(await artifactsOf(w, versionId)).toHaveLength(1);
    expect(await jobsFor(w, first.id)).toBe(1);
  });

  it('pedidos ao mesmo tempo não criam enxurrada de artefatos', async () => {
    const { versionId } = await published();
    const rs = await Promise.all(Array.from({ length: 6 }, () => requestPdf(w, versionId, coach())));
    expect(rs.map((r) => r.status)).toEqual([202, 202, 202, 202, 202, 202]);
    expect(new Set(rs.map((r) => r.body.artifactId)).size).toBe(1);
    expect(await artifactsOf(w, versionId)).toHaveLength(1);
  });

  it('pedidos concorrentes no serviço (uma transação cada, sem o HTTP no meio) também criam um artefato só', async () => {
    const { versionId } = await published();
    const routes = w.ai.app.get(PdfRoutes);
    const actor = { userId: w.A.coachId, sessionId: randomUUID(), roles: { admin: false, coach: true, athlete: false } };
    const rs = await Promise.all(Array.from({ length: 8 }, () => w.ai.db.asTenant(w.A.tenantId, () => routes.request(actor, versionId))));
    expect(new Set(rs.map((r) => r.artifactId)).size).toBe(1);
    expect(await artifactsOf(w, versionId)).toHaveLength(1);
    expect(await jobsFor(w, rs[0]!.artifactId)).toBe(1);
  });

  it('a mesma Idempotency-Key não duplica, nem depois de o artefato ficar ready', async () => {
    const { versionId } = await published();
    const headers = idem();
    const a = await requestPdf(w, versionId, coach(), headers);
    await runJob(w, a.body.artifactId);
    const again = await requestPdf(w, versionId, coach(), headers);
    expect(again.status).toBe(202);
    expect(again.body).toEqual(a.body);
    expect(await artifactsOf(w, versionId)).toHaveLength(1);
  });

  it.each(['ready', 'qa_failed', 'failed'])('último artefato %s: o pedido cria um artefato novo, e o último por created_at passa a valer', async (status) => {
    const { versionId } = await published();
    const old = await insertArtifact(w, versionId, status);
    const r = await requestPdf(w, versionId, coach());
    expect(r.status).toBe(202);
    expect(r.body.artifactId).not.toBe(old);
    expect(await artifactsOf(w, versionId)).toHaveLength(2);
    const meta = await getPdf(w, versionId, coach(), true);
    expect(meta.body).toMatchObject({ artifactId: r.body.artifactId, status: 'pending' });
  });

  it.each(['draft', 'in_review', 'archived'] as const)('versão %s: 409 WEEK_NOT_PUBLISHED com o estado, e nada é criado', async (state) => {
    const { versionId } = await published();
    await w.admin.query("ALTER TABLE week_versions DISABLE TRIGGER week_versions_immutable");
    await w.admin.query('UPDATE week_versions SET state = $2 WHERE id = $1', [versionId, state]);
    await w.admin.query("ALTER TABLE week_versions ENABLE TRIGGER week_versions_immutable");
    const r = await requestPdf(w, versionId, coach());
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: 'WEEK_NOT_PUBLISHED', details: [{ state }] });
    expect(await artifactsOf(w, versionId)).toHaveLength(0);
  });

  it('quem não pode recebe 404 ou 403: outra equipe 404, treinador sem vínculo 404, aluno 403, sem token 401, versão inexistente 404', async () => {
    const { versionId } = await published();
    const un = await unlinkedWeek();
    expect((await requestPdf(w, versionId, w.B.tokens.coach)).status).toBe(404);
    expect((await requestPdf(w, un.versionId, coach())).status).toBe(404);
    expect((await requestPdf(w, versionId, athlete())).status).toBe(403);
    expect((await requestPdf(w, versionId, w.A.tokens.admin)).status).toBe(403);
    expect((await requestPdf(w, randomUUID(), coach())).status).toBe(404);
    expect((await api(w.ai.app, 'POST', `/v1/week-versions/${versionId}/pdf`, { body: {}, headers: idem() })).status).toBe(401);
    expect(await artifactsOf(w, versionId)).toHaveLength(0);
    expect(await artifactsOf(w, un.versionId)).toHaveLength(0);
  });

  it('corpo com campo a mais e id inválido: 400/422 do contrato', async () => {
    const { versionId } = await published();
    const bad = await api<any>(w.ai.app, 'POST', `/v1/week-versions/${versionId}/pdf`, { token: coach(), body: { extra: 1 }, headers: idem() });
    expect([400, 422]).toContain(bad.status);
    expect((await requestPdf(w, 'nao-e-uuid', coach())).status).toBe(400);
  });
});

describe('rota 60 com meta=1: sempre 200 com o estado', () => {
  it('sem artefato: none, tudo nulo; o aluno também; versão sem PDF nunca dá 409 aqui', async () => {
    const { versionId } = await published();
    for (const tk of [coach(), athlete()]) {
      const r = await getPdf(w, versionId, tk, true);
      expect(r.status).toBe(200);
      expect(pdfMetaSchema.parse(r.body)).toMatchObject({ artifactId: null, status: 'none', fileName: null, problems: [], failureCode: null, deliveredAt: null });
    }
  });

  it('pending e rendering: estado e nada de arquivo', async () => {
    const { versionId } = await published();
    const id = await insertArtifact(w, versionId, 'pending');
    expect((await getPdf(w, versionId, coach(), true)).body).toMatchObject({ artifactId: id, status: 'pending', fileName: null, pages: null, bytes: null, generatedAt: null });
    await w.admin.query("UPDATE pdf_artifacts SET status = 'rendering' WHERE id = $1", [id]);
    expect((await getPdf(w, versionId, athlete(), true)).body).toMatchObject({ status: 'rendering' });
  });

  it('ready: nome, páginas, bytes, hora e entrega (a entrega é da versão)', async () => {
    const { versionId } = await published();
    await w.admin.query('UPDATE week_versions SET delivered_at = now() WHERE id = $1', [versionId]);
    const id = await readyArtifact(versionId);
    for (const tk of [coach(), athlete()]) {
      const r = await getPdf(w, versionId, tk, true);
      expect(r.status).toBe(200);
      const m = pdfMetaSchema.parse(r.body);
      expect(m).toMatchObject({ artifactId: id, status: 'ready', fileName: 'Aluno_Exemplo_Sem_3.pdf', pages: 6, bytes: FAKE_PDF_BYTES.length, failureCode: null, problems: [] });
      expect(m.generatedAt).not.toBeNull();
      expect(m.deliveredAt).not.toBeNull();
    }
  });

  it('qa_failed: o treinador vê estado, motivo e problemas com sugestão em português; LINES_OVER_LIMIT da semana cita "Parte 1 e Parte 2"', async () => {
    const { versionId } = await published();
    const id = await insertArtifact(w, versionId, 'qa_failed', { qa: JSON.stringify(qa('LINES_OVER_LIMIT')), failure_code: 'PDF_QA_FAILED' });
    const r = await getPdf(w, versionId, coach(), true);
    expect(r.status).toBe(200);
    const m = pdfMetaSchema.parse(r.body);
    expect(m).toMatchObject({ artifactId: id, status: 'qa_failed', failureCode: 'PDF_QA_FAILED', fileName: null });
    expect(m.problems).toHaveLength(1);
    expect(() => pdfProblemSchema.parse(m.problems[0])).not.toThrow();
    expect(m.problems[0]).toMatchObject({ code: 'LINES_OVER_LIMIT', page: 3, detail: '17 linhas; o máximo é 13' });
    expect(m.problems[0]!.suggestion).toContain('Parte 1 e Parte 2');
  });

  it('qa_failed: para o aluno aparece como failed, sem motivo e sem problemas (L-109)', async () => {
    const { versionId } = await published();
    await insertArtifact(w, versionId, 'qa_failed', { qa: JSON.stringify(qa('LINES_OVER_LIMIT')), failure_code: 'PDF_QA_FAILED' });
    const r = await getPdf(w, versionId, athlete(), true);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'failed', failureCode: null, problems: [], fileName: null });
    expect(r.text).not.toMatch(/LINES_OVER_LIMIT|PDF_QA_FAILED|linhas|Parte 1/);
  });

  it('failed: o treinador vê o motivo, o aluno não', async () => {
    const { versionId } = await published();
    await insertArtifact(w, versionId, 'failed', { failure_code: 'PDF_RENDER_FAILED' });
    expect((await getPdf(w, versionId, coach(), true)).body).toMatchObject({ status: 'failed', failureCode: 'PDF_RENDER_FAILED', problems: [] });
    expect((await getPdf(w, versionId, athlete(), true)).body).toMatchObject({ status: 'failed', failureCode: null, problems: [] });
  });

  it('o último artefato por created_at vale', async () => {
    const { versionId } = await published();
    await insertArtifact(w, versionId, 'failed', { failure_code: 'PDF_RENDER_FAILED', created_at: new Date(Date.now() - 60_000) });
    const newer = await insertArtifact(w, versionId, 'pending', { created_at: new Date() });
    expect((await getPdf(w, versionId, coach(), true)).body).toMatchObject({ artifactId: newer, status: 'pending' });
  });

  it('meta com outro valor: 400', async () => {
    const { versionId } = await published();
    const r = await api<any>(w.ai.app, 'GET', `/v1/week-versions/${versionId}/pdf?meta=2`, { token: coach() });
    expect(r.status).toBe(400);
  });
});

describe('rota 60 sem meta: o arquivo', () => {
  it('treinador com vínculo e o aluno dono baixam o PDF com os cabeçalhos do contrato', async () => {
    const { versionId } = await published();
    const id = await readyArtifact(versionId);
    for (const tk of [coach(), athlete()]) {
      const res = await fetch(`${baseUrl(w.ai.app)}/v1/week-versions/${versionId}/pdf`, { headers: { authorization: `Bearer ${tk}`, 'x-forwarded-for': `10.9.${++seq}.7` } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('application/pdf');
      expect(res.headers.get('content-disposition')).toBe('attachment; filename="Aluno_Exemplo_Sem_3.pdf"');
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      expect(res.headers.get('etag')).toBe(`"${createHash('sha256').update(FAKE_PDF_BYTES).digest('hex')}"`);
      expect(Buffer.from(await res.arrayBuffer()).equals(FAKE_PDF_BYTES)).toBe(true);
    }
    expect(id).toBeTruthy();
  });

  it('outra equipe, treinador sem vínculo e outro aluno recebem 404, igual a versão que não existe', async () => {
    const { versionId } = await published();
    await readyArtifact(versionId);
    const un = await unlinkedWeek();
    const gone = await getPdf(w, randomUUID(), coach());
    expect(gone.status).toBe(404);
    for (const r of [await getPdf(w, versionId, w.B.tokens.coach), await getPdf(w, versionId, w.B.tokens.athlete), await getPdf(w, un.versionId, coach()), await getPdf(w, un.versionId, athlete())]) {
      expect(r.status).toBe(404);
      expect(r.body).toEqual({ error: { ...gone.body.error, requestId: r.body.error.requestId } });
    }
    expect((await getPdf(w, versionId, w.A.tokens.admin)).status).toBe(403);
  });

  it('o aluno só baixa o PDF da própria semana publicada (versão em rascunho: 404)', async () => {
    const { versionId } = await published();
    await readyArtifact(versionId);
    await w.admin.query("ALTER TABLE week_versions DISABLE TRIGGER week_versions_immutable");
    await w.admin.query("UPDATE week_versions SET state = 'archived' WHERE id = $1", [versionId]);
    await w.admin.query("ALTER TABLE week_versions ENABLE TRIGGER week_versions_immutable");
    expect((await getPdf(w, versionId, athlete())).status).toBe(404);
    expect((await getPdf(w, versionId, athlete(), true)).status).toBe(404);
  });

  it.each(['pending', 'rendering', 'failed'])('artefato %s: 409 PDF_NOT_READY para treinador e aluno', async (status) => {
    const { versionId } = await published();
    await insertArtifact(w, versionId, status);
    for (const tk of [coach(), athlete()]) {
      const r = await getPdf(w, versionId, tk);
      expect(r.status).toBe(409);
      expect(r.body.error).toMatchObject({ code: 'PDF_NOT_READY', message: 'O PDF ainda não está pronto.', details: [] });
    }
  });

  it('sem artefato: 409 PDF_NOT_READY', async () => {
    const { versionId } = await published();
    expect((await getPdf(w, versionId, coach())).body.error.code).toBe('PDF_NOT_READY');
  });

  it('ready com o objeto sumido do armazenamento: 409 PDF_NOT_READY', async () => {
    const { versionId } = await published();
    const id = await readyArtifact(versionId);
    await w.store.delete(pdfKey(w.A.tenantId, id));
    expect((await getPdf(w, versionId, coach())).body.error.code).toBe('PDF_NOT_READY');
  });

  it('qa_failed: o treinador recebe 409 PDF_QA_FAILED com os problemas e as sugestões; o aluno recebe PDF_NOT_READY sem detalhe', async () => {
    const { versionId } = await published();
    await insertArtifact(w, versionId, 'qa_failed', { qa: JSON.stringify(qa('PAGE_OVERFLOW', 2)), failure_code: 'PDF_QA_FAILED' });
    const c = await getPdf(w, versionId, coach());
    expect(c.status).toBe(409);
    expect(c.body.error).toMatchObject({ code: 'PDF_QA_FAILED', message: 'O PDF não passou na checagem de qualidade.' });
    expect(c.body.error.details).toHaveLength(1);
    expect(c.body.error.details[0].problems[0]).toMatchObject({ code: 'PAGE_OVERFLOW', page: 2, suggestion: expect.stringContaining('Parte 1 e Parte 2') });
    const a = await getPdf(w, versionId, athlete());
    expect(a.status).toBe(409);
    expect(a.body.error).toMatchObject({ code: 'PDF_NOT_READY', details: [] });
    expect(a.text).not.toMatch(/PAGE_OVERFLOW|PDF_QA_FAILED|Parte 1/);
  });

  it('código de QA que a tabela não conhece recebe sugestão de nova tentativa; sugestão de WOD não cita partes', async () => {
    const { suggestionFor } = await import('../../src/modules/pdf/app/qa-suggestions.js');
    expect(suggestionFor('week', 'CODIGO_NOVO')).toContain('Gere o PDF de novo');
    expect(suggestionFor('wod', 'LINES_OVER_LIMIT')).toBe('O dia tem mais de 13 linhas. Corte um movimento ou reduza os blocos.');
    expect(suggestionFor('wod', 'PAGE_OVERFLOW')).not.toMatch(/Parte/);
    expect(suggestionFor('week', 'LINES_OVER_LIMIT')).toContain('Parte 1 e Parte 2');
  });
});
