/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-022, critérios 6b, 7, 8, 9 e 17: o PDF do WOD (trabalho pdf.render do tipo wod, restrições da tabela, rotas 81 e 82, isolamento).
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WodQueryServiceImpl } from '../../src/modules/wods/app/wod-query.service.js';
import { wodBodySchema } from '../../src/modules/pdf/index.js';
import { FAKE_PDF_BYTES } from '../../src/modules/pdf/infra/fake-pdf.client.js';
import type { WodDto } from '../../src/modules/wods/index.js';
import { Db } from '../../src/platform/db/index.js';
import { IdempotencyInterceptor } from '../../src/platform/idempotency/index.js';
import { contractSchema } from '../pdf/support.js';
import { baseUrl } from '../support/app.js';
import { newAthlete, type Person } from '../wods/support.js';
import { artifactRow, artifactsOfWod, buildWorld, idem, jobsFor, mkWod, readyWod, runJob, type World } from './support.js';

let w: World;
let member: Person; // aluno da turma
let outsider: Person; // aluno de outra turma
let cohort: string;
let otherCohort: string;
const coach = () => w.A.tokens.coach;

beforeAll(async () => {
  w = await buildWorld('wodpdf');
  member = await newAthlete(w.admin, w.A, 'Aluno Exemplo Membro');
  outsider = await newAthlete(w.admin, w.A, 'Aluno Exemplo Fora');
  cohort = (await w.send('POST', '/v1/cohorts', coach(), { name: 'Turma PDF', athleteIds: [member.id] })).body.id;
  otherCohort = (await w.send('POST', '/v1/cohorts', coach(), { name: 'Turma Outra', athleteIds: [outsider.id] })).body.id;
});
afterAll(async () => { await w?.close(); });

/** Captura o corpo que o trabalho envia ao cliente de PDF falso (o cliente não guarda o corpo). */
function captureBodies(): { bodies: unknown[]; restore: () => void } {
  const bodies: unknown[] = [];
  const original = w.fake.render.bind(w.fake);
  const spy = vi.spyOn(w.fake, 'render').mockImplementation((kind, body, ctx) => {
    bodies.push(JSON.parse(JSON.stringify(body)));
    return original(kind, body, ctx);
  });
  return { bodies, restore: () => spy.mockRestore() };
}
const getPdf = (wodId: string, token: string, meta = false) => w.get(`/v1/wods/${wodId}/pdf${meta ? '?meta=1' : ''}`, token);
const requestPdf = (wodId: string, token: string = coach()) => w.send('POST', `/v1/wods/${wodId}/pdf`, token, {}, idem());

describe('critério 7: publicar cria o artefato e o trabalho; o WOD continua publicado em qualquer resultado do PDF', () => {
  it('publicar cria um artefato pending com wod_id e enfileira pdf.render', async () => {
    const wodId = await mkWod(w, { over: { cohortId: cohort } });
    const rows = await artifactsOfWod(w, wodId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'wod', wod_id: wodId, week_version_id: null, status: 'pending', attempt: 0 });
    expect(await jobsFor(w, rows[0].id)).toBe(1);
    // O PDF atrasado não esconde o WOD: o aluno da turma já o vê, com o PDF em pending.
    const list = await w.get('/v1/athletes/me/wods', member.token);
    expect(list.body.items.find((i: any) => i.id === wodId)?.pdf).toEqual({ status: 'pending' });
  });

  it('com o cliente ok o artefato fica ready com WOD_...pdf; o corpo não traz aluno, notas nem dado de saúde', async () => {
    const cap = captureBodies();
    try {
      const wodId = await mkWod(w, { over: { title: 'Treino Ração 🔥', cohortId: cohort, notes: 'Observação reservada do treinador' } });
      const [a] = await artifactsOfWod(w, wodId);
      w.fake.setScenario('ok');
      await runJob(w, a.id);
      const row = await artifactRow(w, a.id);
      expect(row).toMatchObject({ status: 'ready', pages: 1, file_name: 'WOD_Treino_Racao.pdf', failure_code: null });
      expect(Buffer.from(row.sha256).toString('hex')).toBe(createHash('sha256').update(FAKE_PDF_BYTES).digest('hex'));
      expect(await w.store.get(row.storage_key)).toEqual(FAKE_PDF_BYTES);

      expect(cap.bodies).toHaveLength(1);
      const body = cap.bodies[0] as any;
      expect(wodBodySchema.safeParse(body).success).toBe(true);
      expect(contractSchema.safeParse(body).success).toBe(true);
      expect(body).toMatchObject({ kind: 'wod', request_id: 'req-wod', expected: { pages: 1 }, wod: { title: 'Treino Ração', modality: 'Solo', format_badge: 'For Time' } });
      expect(body.video_base_url).toMatch(/^https:\/\//);
      const json = JSON.stringify(body);
      for (const p of [member, outsider]) for (const v of [p.id, p.name, `${p.id}@exemplo.test`]) expect(json).not.toContain(v);
      for (const v of [w.A.athleteId, w.A.emails.athlete, w.A.coachId, w.A.emails.coach, 'athlete a', 'coach a']) expect(json).not.toContain(v);
      expect(json).not.toContain('Observação reservada'); // as notas do WOD não vão ao PDF (L-107)
      expect(json).not.toMatch(/injur|lesao|consent|photo|meal|measure/i);
      expect((await w.admin.query('SELECT state FROM wods WHERE id = $1', [wodId])).rows[0].state).toBe('published');
    } finally {
      cap.restore();
    }
  });

  it('qa_failed e falha permanente: o artefato registra o estado e o WOD continua publicado e visível ao aluno', async () => {
    for (const [scenario, status, failure] of [['qa_failed', 'qa_failed', 'PDF_QA_FAILED'], ['failed', 'failed', 'PDF_RENDER_FAILED']] as const) {
      const wodId = await mkWod(w, { over: { cohortId: cohort } });
      const [a] = await artifactsOfWod(w, wodId);
      w.fake.setScenario(scenario);
      await runJob(w, a.id);
      expect(await artifactRow(w, a.id), scenario).toMatchObject({ status, failure_code: failure });
      expect((await w.admin.query('SELECT state FROM wods WHERE id = $1', [wodId])).rows[0].state).toBe('published');
      const item = (await w.get('/v1/athletes/me/wods', member.token)).body.items.find((i: any) => i.id === wodId);
      expect(item?.pdf, scenario).toEqual({ status: 'failed' }); // o aluno vê qa_failed como failed (L-119)
      expect((await w.get(`/v1/wods/${wodId}/board`, member.token)).status).toBe(200);
    }
    w.fake.setScenario('ok');
  });
});

describe('critério 6b: linha sem vídeo', () => {
  it('o exercício sem consulta de vídeo sai com video_query nulo, expected.links conta só as linhas com vídeo e o artefato fica ready', async () => {
    const query = w.app.get(WodQueryServiceImpl);
    const original = query.getForRender.bind(query);
    // O catálogo exige consulta em todo exercício; o teste apaga a do primeiro movimento na leitura, como um catálogo sem a consulta.
    const spy = vi.spyOn(query, 'getForRender').mockImplementation(async (id: string) => {
      const wod = await original(id);
      if (!wod) return wod;
      const [b] = wod.blocks;
      return { ...wod, blocks: [{ ...b!, movements: b!.movements.map((m, i) => (i === 0 ? { ...m, videoQuery: '' } : m)) }, ...wod.blocks.slice(1)] } as WodDto;
    });
    const cap = captureBodies();
    try {
      const wodId = await mkWod(w, { movements: [{ reps: 21 }, { reps: 15 }, { reps: null, calories: 12 }] });
      const [a] = await artifactsOfWod(w, wodId);
      await runJob(w, a.id);
      const body = cap.bodies[0] as any;
      const rows = body.wod.blocks[0].rows;
      expect(rows.map((r: any) => r.video_query === null)).toEqual([true, false, false]);
      expect(rows.map((r: any) => r.kind)).toEqual(['reps', 'reps', 'cond']);
      expect(body.expected).toEqual({ pages: 1, links: 2 });
      expect(contractSchema.safeParse(body).success).toBe(true);
      const row = await artifactRow(w, a.id);
      expect(row.status).toBe('ready');
      expect(row.qa.links).toEqual({ expected: 2, actual: 2, with_entities: 0 });
    } finally {
      cap.restore();
      spy.mockRestore();
    }
  });
});

describe('critério 8: restrições da tabela e volta da migração', () => {
  const ins = (over: Record<string, unknown>) => {
    const cols: Record<string, unknown> = { tenant_id: w.A.tenantId, status: 'pending', ...over };
    const keys = Object.keys(cols);
    return w.admin.query(`INSERT INTO pdf_artifacts (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(cols));
  };
  const code = async (p: Promise<unknown>): Promise<string> => { try { await p; return 'ok'; } catch (e) { return `${(e as { code?: string }).code}:${(e as { constraint?: string }).constraint ?? ''}`; } };

  it('wod sem wod_id, os dois alvos, e week com wod_id são recusados; wod de outra equipe também', async () => {
    const wodId = w.A.ids.wodId!;
    expect(await code(ins({ kind: 'wod' }))).toBe('23514:pdf_artifacts_target_check');
    expect(await code(ins({ kind: 'wod', wod_id: wodId, week_version_id: w.A.ids.weekVersionId }))).toBe('23514:pdf_artifacts_target_check');
    expect(await code(ins({ kind: 'week', week_version_id: w.A.ids.weekVersionId, wod_id: wodId }))).toBe('23514:pdf_artifacts_target_check');
    expect(await code(ins({ kind: 'wod', wod_id: w.B.ids.wodId }))).toBe('23503:pdf_artifacts_wod_fkey');
    expect(await code(ins({ kind: 'wod', wod_id: wodId }))).toBe('ok');
    expect(await code(ins({ kind: 'week', week_version_id: w.A.ids.weekVersionId }))).toBe('ok');
  });

  it('down.sql desce e migration.sql sobe sem mudar as linhas kind=week (numa transação desfeita no fim)', async () => {
    const dir = new URL('../../prisma/migrations/202701010022_s5_pdf_wod/', import.meta.url);
    const cols = 'id, tenant_id, created_at, updated_at, kind, week_version_id, status, attempt, storage_key, file_name, sha256, bytes, pages, qa, failure_code, generated_at';
    const weekSum = async () => (await w.admin.query(
      `SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t.id), '')) AS s, count(*)::int AS n FROM (SELECT ${cols} FROM pdf_artifacts WHERE kind = 'week') t`,
    )).rows[0];
    const wodCount = async () => Number((await w.admin.query("SELECT count(*) AS n FROM pdf_artifacts WHERE kind = 'wod'")).rows[0].n);
    await w.admin.query('BEGIN');
    try {
      const before = await weekSum();
      expect(before.n).toBeGreaterThan(0);
      expect(await wodCount()).toBeGreaterThan(0);
      await w.admin.query(readFileSync(new URL('down.sql', dir), 'utf8'));
      expect(await weekSum()).toEqual(before);
      expect((await w.admin.query("SELECT 1 FROM information_schema.columns WHERE table_name = 'pdf_artifacts' AND column_name = 'wod_id'")).rowCount).toBe(0);
      await w.admin.query(readFileSync(new URL('migration.sql', dir), 'utf8'));
      expect(await weekSum()).toEqual(before);
      expect(await wodCount()).toBe(0); // a descida apagou os registros de PDF de WOD
    } finally {
      await w.admin.query('ROLLBACK');
    }
    expect(await wodCount()).toBeGreaterThan(0);
  });
});

describe('critério 9: rotas 81 e 82', () => {
  it('o aluno da turma baixa o PDF ready (200, application/pdf, no-store, attachment)', async () => {
    const { wodId } = await readyWod(w, { over: { cohortId: cohort, title: 'Treino Exemplo' } });
    const r = await fetch(`${baseUrl(w.app)}/v1/wods/${wodId}/pdf`, { headers: { authorization: `Bearer ${member.token}` } });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('application/pdf');
    expect(r.headers.get('cache-control')).toContain('no-store');
    expect(r.headers.get('content-disposition')).toBe('attachment; filename="WOD_Treino_Exemplo.pdf"');
    expect(r.headers.get('etag')).toBe(`"${createHash('sha256').update(FAKE_PDF_BYTES).digest('hex')}"`);
    expect(Buffer.from(await r.arrayBuffer())).toEqual(FAKE_PDF_BYTES);
    const meta = await getPdf(wodId, member.token, true);
    expect(meta.status).toBe(200);
    expect(meta.body).toMatchObject({ status: 'ready', fileName: 'WOD_Treino_Exemplo.pdf', pages: 1, failureCode: null, problems: [] });
    expect(meta.body).not.toHaveProperty('deliveredAt');
  });

  it('aluno de outra turma, WOD em rascunho, WOD de outra equipe e id inexistente: 404 com o mesmo corpo; sem token 401', async () => {
    const { wodId } = await readyWod(w, { over: { cohortId: cohort } });
    const draft = await mkWod(w, { publish: false, over: { cohortId: cohort } });
    const strip = (b: any) => JSON.stringify({ ...b, error: { ...b.error, requestId: '-' } });
    const cases = [
      await getPdf(wodId, outsider.token), await getPdf(draft, member.token), await getPdf(draft, coach()), await getPdf(w.B.ids.wodId!, member.token),
      await getPdf(w.B.ids.wodId!, coach()), await getPdf(randomUUID(), member.token), await getPdf(wodId, outsider.token, true),
    ];
    expect(cases.map((c) => c.status)).toEqual([404, 404, 404, 404, 404, 404, 404]);
    expect(new Set(cases.map((c) => strip(c.body))).size).toBe(1);
    expect((await w.get(`/v1/wods/${wodId}/pdf`, '')).status).toBe(401);
    expect((await w.send('POST', `/v1/wods/${wodId}/pdf`, '', {}, idem())).status).toBe(401);
  });

  it('rota 82 com a chave retomada depois de uma queda (efeito gravado, done não): a repetição 61 s depois devolve o mesmo artefato', async () => {
    const { wodId } = await readyWod(w, { over: { cohortId: cohort } });
    const key = randomUUID();
    const spy = vi.spyOn(IdempotencyInterceptor.prototype as unknown as { complete: () => Promise<unknown> }, 'complete').mockRejectedValueOnce(new Error('queda simulada'));
    try {
      expect((await w.send('POST', `/v1/wods/${wodId}/pdf`, coach(), {}, { 'idempotency-key': key })).status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    const created = (await artifactsOfWod(w, wodId)).filter((a) => a.status === 'pending');
    expect(created).toHaveLength(1);
    await w.admin.query("UPDATE pdf_artifacts SET status = 'failed', failure_code = 'PDF_RENDER_FAILED' WHERE id = $1", [created[0].id]); // terminou: um pedido novo criaria outro
    await w.admin.query(`UPDATE idempotency_keys SET created_at = now() - interval '61 seconds' WHERE key = $1`, [key]);
    const again = await w.send('POST', `/v1/wods/${wodId}/pdf`, coach(), {}, { 'idempotency-key': key });
    expect(again.status).toBe(202);
    expect(again.body).toEqual({ artifactId: created[0].id, status: 'pending' });
    expect(await artifactsOfWod(w, wodId)).toHaveLength(2); // o do publicar e o da rota 82; nenhum terceiro
    expect(await jobsFor(w, created[0].id)).toBe(1);
  });

  it('pending responde 409 PDF_NOT_READY; com meta=1 responde 200 com o estado', async () => {
    const wodId = await mkWod(w, { over: { cohortId: cohort } });
    const r = await getPdf(wodId, member.token);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('PDF_NOT_READY');
    expect((await getPdf(wodId, coach())).body.error.code).toBe('PDF_NOT_READY');
    expect((await getPdf(wodId, member.token, true)).body).toMatchObject({ status: 'pending', fileName: null });
  });

  it('qa_failed: o treinador recebe 409 PDF_QA_FAILED com problemas e sugestão do WOD; o aluno recebe PDF_NOT_READY e vê failed', async () => {
    const wodId = await mkWod(w, { over: { cohortId: cohort } });
    const [a] = await artifactsOfWod(w, wodId);
    w.fake.setScenario('qa_failed');
    await runJob(w, a.id);
    w.fake.setScenario('ok');
    const c = await getPdf(wodId, coach());
    expect(c.status).toBe(409);
    expect(c.body.error.code).toBe('PDF_QA_FAILED');
    expect(c.body.error.details[0].problems[0]).toMatchObject({ code: 'LINES_OVER_LIMIT', suggestion: 'O dia tem mais de 13 linhas. Corte um movimento ou reduza os blocos.' });
    const cm = await getPdf(wodId, coach(), true);
    expect(cm.body).toMatchObject({ status: 'qa_failed', failureCode: 'PDF_QA_FAILED' });
    expect(cm.body.problems[0].suggestion).not.toContain('Parte 1');
    const m = await getPdf(wodId, member.token);
    expect(m.body.error.code).toBe('PDF_NOT_READY');
    expect((await getPdf(wodId, member.token, true)).body).toMatchObject({ status: 'failed', failureCode: null, problems: [] });
  });

  it('o treinador regera (202, nova linha; a mais recente vale e a anterior fica); com pending devolve o mesmo artefato', async () => {
    const { wodId, artifactId } = await readyWod(w, { over: { cohortId: cohort } });
    const r = await requestPdf(wodId);
    expect(r.status).toBe(202);
    expect(r.body.status).toBe('pending');
    expect(r.body.artifactId).not.toBe(artifactId);
    const rows = await artifactsOfWod(w, wodId);
    expect(rows.map((x) => [x.id, x.status])).toEqual([[artifactId, 'ready'], [r.body.artifactId, 'pending']]);
    expect(await jobsFor(w, r.body.artifactId)).toBe(1);
    expect((await getPdf(wodId, coach(), true)).body).toMatchObject({ artifactId: r.body.artifactId, status: 'pending' });
    const again = await requestPdf(wodId);
    expect(again.body).toEqual({ artifactId: r.body.artifactId, status: 'pending' });
    expect(await artifactsOfWod(w, wodId)).toHaveLength(2);
  });

  it('regerar WOD em rascunho responde 409 CONFLICT; WOD de outra equipe 404; aluno 403', async () => {
    const draft = await mkWod(w, { publish: false });
    const r = await requestPdf(draft);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('CONFLICT');
    expect(await artifactsOfWod(w, draft)).toHaveLength(0);
    expect((await requestPdf(w.B.ids.wodId!)).status).toBe(404);
    expect((await requestPdf(w.A.ids.wodId!, member.token)).status).toBe(403);
  });

  it('o WOD de outra turma também é baixado pelo treinador (qualquer WOD publicado da equipe)', async () => {
    const { wodId } = await readyWod(w, { over: { cohortId: otherCohort } });
    expect((await getPdf(wodId, coach())).status).toBe(200);
    expect((await getPdf(wodId, member.token)).status).toBe(404);
  });
});

describe('critério 17: isolamento', () => {
  it('o trabalho pdf.render com o artefato da equipe A e a equipe B na carga não lê nem altera nada de A', async () => {
    const wodId = await mkWod(w);
    const [a] = await artifactsOfWod(w, wodId);
    const calls = w.fake.calls.length;
    await runJob(w, a.id, w.B.tenantId);
    expect(w.fake.calls.length).toBe(calls);
    expect(await artifactRow(w, a.id)).toMatchObject({ status: 'pending', attempt: 0 });
  });
  it('a equipe B não vê o artefato de WOD da equipe A pela RLS', async () => {
    const db = w.app.get(Db);
    const seen = await db.asTenant(w.B.tenantId, () => db.transaction(() => db.client().$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pdf_artifacts WHERE wod_id = ${w.A.ids.wodId!}::uuid`));
    expect(seen[0]!.n).toBe(0);
  });
});
