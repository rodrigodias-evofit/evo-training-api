// HIST-ET-020: o ciclo inteiro contra a pilha real (scripts/e2e-stack.mjs up + scripts/e2e-seed.mjs).
// Um describe sequencial: cada `it` depende do anterior. Rode com `heavy yarn vitest run test/e2e --maxWorkers=1`.
// Tempos (RNF-3): ai_proposal_ms <= 90000 e pdf_ms <= 30000, gravados em test/e2e/out/metrics.json.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApi, waitFor, type Res } from './helpers/api.js';
import { DbCount } from './helpers/db-count.js';
import { loadSeed, type Seed } from './helpers/seed.js';
import { OUT, record, stack, stackReady } from './helpers/stack.js';

const AI_LIMIT_MS = 90_000;
const PDF_LIMIT_MS = 30_000;

/* eslint-disable @typescript-eslint/no-explicit-any -- as respostas são conferidas campo a campo contra o contrato */
type Any = any;

describe.skipIf(!stackReady)('ciclo completo com a pilha real', { timeout: 180_000 }, () => {
  let seed: Seed;
  let api: ReturnType<typeof makeApi>;
  let counter: DbCount;
  const tok: Record<'coachA' | 'athleteA' | 'adminA' | 'coachB' | 'athleteB', string> = { coachA: '', athleteA: '', adminA: '', coachB: '', athleteB: '' };
  let startDate = '';
  let versionId = '';
  let aiRequestId = '';
  let t0 = 0;
  let approvedAt = 0;
  let version: Any;
  const sessionId = randomUUID();
  const deviceId = randomUUID();
  const alertId = randomUUID();
  let ops: Any[] = [];
  let A: string;
  let B: string;

  beforeAll(async () => {
    seed = loadSeed();
    api = makeApi(stack().apiUrl);
    counter = new DbCount(stack().db);
    A = seed.A.teamId;
    B = seed.B.teamId;
    tok.coachA = await api.login(seed.A.coach.email);
    tok.athleteA = await api.login(seed.A.athlete.email, undefined, 'mobile');
    tok.adminA = await api.login(seed.A.admin.email);
    tok.coachB = await api.login(seed.B.coach.email);
    tok.athleteB = await api.login(seed.B.athlete.email, undefined, 'mobile');
    const team = await api.get<Any>('/v1/team', { token: tok.coachA });
    expect(team.status).toBe(200);
    startDate = new Intl.DateTimeFormat('en-CA', { timeZone: team.body.timezone ?? 'America/Sao_Paulo' }).format(new Date());
    const weeks = await api.get<Any>(`/v1/athletes/${seed.A.athlete.id}/weeks`, { token: tok.coachA });
    if (weeks.status === 200 && weeks.body.items.length > 0) throw new Error('o aluno A já tem semana: derrube e suba a pilha de novo (e2e-stack down, up e e2e-seed)');
  });
  afterAll(async () => {
    await counter?.close();
  });

  const athletePath = () => `/v1/athletes/${seed.A.athlete.id}/weeks`;

  it('1 treinador pede a proposta sem (a) health: exige a confirmação das restrições', async () => {
    const r1 = await api.post<Any>(athletePath(), { startDate, intent: 'progredir', startedFrom: 'ai' }, { token: tok.coachA, idempotencyKey: true });
    expect(r1.status).toBe(409);
    expect(r1.body.error.code).toBe('RESTRICTION_CONFIRM_REQUIRED');
    t0 = Date.now();
    const r2 = await api.post<Any>(athletePath(), { startDate, intent: 'progredir', startedFrom: 'ai', restrictionConfirmed: true }, { token: tok.coachA, idempotencyKey: true });
    expect(r2.status).toBe(202);
    versionId = r2.body.versionId;
    aiRequestId = r2.body.aiRequestId;
    expect(aiRequestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('2 a IA falsa entrega a semana em até 90 s', async () => {
    const done = await api.pollAiRequest(aiRequestId, tok.coachA, AI_LIMIT_MS);
    const ms = Date.now() - t0;
    record('ai_proposal_ms', ms);
    expect(done.status).toBe('succeeded');
    expect(ms).toBeLessThanOrEqual(AI_LIMIT_MS);
    const v = await api.get<Any>(`/v1/week-versions/${versionId}`, { token: tok.coachA });
    expect(v.status).toBe(200);
    expect(v.body.view).toBe('coach');
    expect(v.body.state).toBe('draft');
    expect(v.body.source).toBe('ai');
    expect(v.body.days).toHaveLength(5); // ficha: 5 dias por semana
    expect(v.body.restrictionConfirmedAt).not.toBeNull();
    version = v.body;
  });

  it('3 revisão: validação sem violação dura; edita um item; confirma pendências', async () => {
    const val = await api.post<Any>(`/v1/week-versions/${versionId}/validate`, {}, { token: tok.coachA });
    expect(val.status).toBe(200);
    expect(val.body.errors.filter((e: Any) => e.rule !== 'R12')).toEqual([]);
    // Edita um item: a primeira série de força ganha uma repetição. A árvore inteira vai de volta (a rota troca tudo).
    const days = version.days.map((d: Any) => ({
      dayIndex: d.dayIndex, title: d.title, parts: d.parts,
      blocks: d.blocks.map((b: Any) => ({
        part: b.part, kind: b.kind, title: b.title, format: b.format, formatParams: b.formatParams, description: b.description,
        items: b.items.map((i: Any) => ({
          id: i.id, exerciseId: i.exerciseId, sets: i.sets, reps: i.reps, perSide: i.perSide, durationSec: i.durationSec, distanceM: i.distanceM,
          calories: i.calories, loadKind: i.loadKind, loadValue: i.loadValue, rpe: i.rpe, note: i.note,
        })),
      })),
    }));
    // Primeiro item do primeiro bloco de força do dia 1. A gravação troca a árvore inteira e os ids dos itens mudam: a conferência é pela posição.
    const where = (ds: Any[]) => ds.find((d: Any) => d.dayIndex === 1).blocks.find((b: Any) => b.kind === 'strength').items[0];
    const target = where(days);
    target.reps = (target.reps ?? 5) + 1;
    const put = await api.put<Any>(`/v1/week-versions/${versionId}/content`, { days }, { token: tok.coachA, ifMatch: version.revision });
    expect(put.status).toBe(200);
    expect(put.body.revision).toBe(version.revision + 1);
    expect(put.body.validation.errors.filter((e: Any) => e.rule !== 'R12')).toEqual([]);
    const edited = where(put.body.version.days);
    expect(edited.reps).toBe(target.reps);
    expect(edited.exerciseId).toBe(target.exerciseId);
    version = put.body.version;
    if (put.body.validation.pendingChangeCount > 0) {
      const pending = version.days.flatMap((d: Any) => d.blocks).flatMap((b: Any) => b.items).filter((i: Any) => i.change?.pending ?? i.change);
      const dec = await api.put<Any>(`/v1/week-versions/${versionId}/change-decisions`, { decisions: pending.map((i: Any) => ({ itemId: i.id, decision: 'confirm' })) }, { token: tok.coachA, ifMatch: version.revision });
      expect(dec.status).toBe(200);
      expect(dec.body.pending).toEqual([]);
      version = dec.body.version;
    }
    const again = await api.post<Any>(`/v1/week-versions/${versionId}/validate`, {}, { token: tok.coachA });
    expect(again.body.errors).toEqual([]);
    expect(again.body.pendingChangeCount).toBe(0);
  });

  /** Aprova confirmando os avisos que o servidor devolve (W01 a W05). */
  async function approve(id: string): Promise<Res<Any>> {
    let r = await api.post<Any>(`/v1/week-versions/${id}/approve`, { confirmedWarnings: [] }, { token: tok.coachA, idempotencyKey: true });
    if (r.status === 422 && r.body.error.code === 'WARNING_NOT_CONFIRMED') {
      const codes = r.body.error.details[0].codes as string[];
      expect(codes.length).toBeGreaterThan(0);
      r = await api.post<Any>(`/v1/week-versions/${id}/approve`, { confirmedWarnings: codes }, { token: tok.coachA, idempotencyKey: true });
    }
    return r;
  }

  it('4 aprovação: confirma os avisos devolvidos, aprova (restrictionConfirmed já registrado), semana published', async () => {
    const r = await approve(versionId);
    approvedAt = Date.now();
    expect(r.status).toBe(200);
    expect(r.body.state).toBe('published');
    expect(r.body.approvedByName).toBe(seed.A.coach.name);
    expect(r.body.pdfStatus).toBe('pending');
  });

  it('5 PDF real: pdf_artifacts ready em até 30 s, nome Aluno_Exemplo_Sem_1.pdf, começa com %PDF, delivered_at preenchido, páginas esperadas', async () => {
    const meta = await waitFor(async () => {
      const m = await api.get<Any>(`/v1/week-versions/${versionId}/pdf?meta=1`, { token: tok.coachA });
      expect(m.status).toBe(200);
      if (m.body.status === 'qa_failed' || m.body.status === 'failed') throw new Error(`PDF ${m.body.status}: ${m.body.failureCode} ${JSON.stringify(m.body.problems)}`);
      return m.body.status === 'ready' ? m.body : undefined;
    }, { timeoutMs: PDF_LIMIT_MS + 5_000, everyMs: 250 });
    const ms = Date.now() - approvedAt;
    record('pdf_ms', ms);
    expect(ms).toBeLessThanOrEqual(PDF_LIMIT_MS);
    expect(meta.fileName).toBe('Aluno_Exemplo_Sem_1.pdf');
    expect(meta.deliveredAt).not.toBeNull();
    const file = await api.get(`/v1/week-versions/${versionId}/pdf`, { token: tok.coachA, raw: true });
    expect(file.status).toBe(200);
    expect(file.bytes!.subarray(0, 4).toString('latin1')).toBe('%PDF');
    expect(file.headers.get('content-disposition')).toContain('Aluno_Exemplo_Sem_1.pdf');
    // O corpo real que a API mandou ao serviço de PDF, gravado pelo espião de rede da pilha.
    const payloadFile = join(OUT, 'week-payload.json');
    expect(existsSync(payloadFile)).toBe(true);
    const payload = JSON.parse(readFileSync(payloadFile, 'utf8'));
    expect(payload.file_name).toBe('Aluno_Exemplo_Sem_1.pdf');
    expect(meta.pages).toBe(payload.expected.pages);
    const v = await api.get<Any>(`/v1/week-versions/${versionId}`, { token: tok.coachA });
    expect(v.body.deliveredAt).not.toBeNull();
  });

  it('6 aluno: rota 62 mostra a semana; pacote sem internet tem weeks.current e ETag; 304 na segunda chamada', async () => {
    const cur = await api.get<Any>('/v1/athletes/me/weeks/current', { token: tok.athleteA });
    expect(cur.status).toBe(200);
    expect(cur.body.current.versionId).toBe(versionId);
    expect(cur.body.current.view).toBe('athlete');
    const pack = await api.get<Any>('/v1/athletes/me/offline-pack', { token: tok.athleteA });
    expect(pack.status).toBe(200);
    expect(pack.body.weeks.current.versionId).toBe(versionId);
    const etag = pack.headers.get('etag');
    expect(etag).toMatch(/^"[0-9a-f]{64}"$/);
    const again = await api.get('/v1/athletes/me/offline-pack', { token: tok.athleteA, ifNoneMatch: etag! });
    expect(again.status).toBe(304);
  });

  it('7 aluno: 1 sessão e 20 séries enviadas duas vezes: 1a applied, 2a duplicate; o banco tem 1 sessão e 20 séries', async () => {
    const day1 = version.days.find((d: Any) => d.dayIndex === 1);
    const items = day1.blocks.flatMap((b: Any) => b.items);
    const started = new Date(Date.now() - 60 * 60_000).toISOString();
    ops = [{ seq: 0, entity: 'session', id: sessionId, rev: 1, deleted: false, data: { weekVersionId: versionId, dayIndex: 1, deviceId, startedAt: started, finishedAt: null, effortRpe: null, note: null } }];
    const setNo = new Map<string, number>();
    for (let i = 0; i < 20; i++) {
      const it = items[i % items.length];
      const n = (setNo.get(it.id) ?? 0) + 1;
      setNo.set(it.id, n);
      ops.push({ seq: i + 1, entity: 'set', id: randomUUID(), rev: 1, deleted: false, data: { sessionId, weekItemId: it.id, exerciseId: it.exerciseId, setNo: n, loadKg: 40, reps: 8, rpe: 7, done: true, performedAt: started } });
    }
    const first = await api.post<Any>('/v1/sync/batch', { deviceId, ops }, { token: tok.athleteA });
    expect(first.status).toBe(200);
    // `soft`: com uma falha aqui, a contagem de linhas logo abaixo também roda e aparece no relatório.
    expect.soft(first.body.results.map((r: Any) => r.result)).toEqual(Array(21).fill('applied'));
    const second = await api.post<Any>('/v1/sync/batch', { deviceId, ops }, { token: tok.athleteA });
    expect(second.status).toBe(200);
    expect.soft(second.body.results.map((r: Any) => r.result)).toEqual(Array(21).fill('duplicate'));
    expect(await counter.count(A, 'workout_sessions', 'athlete_id = $1::uuid', seed.A.athlete.id)).toBe(1);
    expect(await counter.count(A, 'workout_sets', 'session_id = $1::uuid', sessionId)).toBe(20);
  });

  it('8 dor sem (a): CONSENT_REQUIRED e pain_alerts com zero linhas; depois de conceder (a): applied e o treinador vê o alerta e a nota, com access.health_read gravado', async () => {
    const exerciseId = ops[1].data.exerciseId as string;
    const pain = [{ seq: 0, entity: 'pain_alert', id: alertId, rev: 1, deleted: false, data: { sessionId, exerciseId, note: 'Dor leve no joelho ao descer' } }];
    const denied = await api.post<Any>('/v1/sync/batch', { deviceId, ops: pain }, { token: tok.athleteA });
    expect(denied.status).toBe(200);
    expect(denied.body.results[0]).toMatchObject({ result: 'rejected', code: 'CONSENT_REQUIRED', action: 'retry_after_consent' });
    expect(await counter.count(A, 'pain_alerts')).toBe(0);

    const texts = await api.get<Any>('/v1/consents/texts', { token: tok.athleteA });
    const health = texts.body.texts.find((t: Any) => t.kind === 'health');
    const grant = await api.post<Any>('/v1/athletes/me/consents', { kind: 'health', textVersion: health.version, decision: 'granted' }, { token: tok.athleteA });
    expect(grant.status).toBe(200);
    expect(grant.body.state).toBe('granted');

    const readsBefore = await counter.count(A, 'audit_log', "action = 'access.health_read'");
    const ok = await api.post<Any>('/v1/sync/batch', { deviceId, ops: pain }, { token: tok.athleteA });
    expect(ok.body.results[0].result).toBe('applied');
    expect(await counter.count(A, 'pain_alerts')).toBe(1);
    const list = await api.get<Any>('/v1/pain-alerts?unseen=true', { token: tok.coachA });
    expect(list.status).toBe(200);
    const mine = list.body.items.find((a: Any) => a.id === alertId);
    expect(mine).toMatchObject({ athleteId: seed.A.athlete.id, sessionId, exerciseId, note: 'Dor leve no joelho ao descer', seenAt: null });
    expect(await counter.count(A, 'audit_log', "action = 'access.health_read'")).toBeGreaterThan(readsBefore);
  });

  it('9 republicação: new-version, aprovação, sessão antiga com madeOnSupersededVersion = true', async () => {
    const nv = await api.post<Any>(`/v1/week-versions/${versionId}/new-version`, {}, { token: tok.coachA, idempotencyKey: true });
    expect(nv.status).toBe(201);
    expect(nv.body.versionNo).toBe(2);
    const r = await approve(nv.body.versionId);
    expect(r.status).toBe(200);
    expect(r.body.state).toBe('published');
    const sessions = await api.get<Any>(`/v1/athletes/${seed.A.athlete.id}/sessions`, { token: tok.coachA });
    expect(sessions.status).toBe(200);
    const s = sessions.body.items.find((x: Any) => x.id === sessionId);
    expect(s).toMatchObject({ weekVersionId: versionId, setsDone: 20, madeOnSupersededVersion: true });
    const cur = await api.get<Any>('/v1/athletes/me/weeks/current', { token: tok.athleteA });
    expect(cur.body.current.versionId).toBe(nv.body.versionId);
    expect(cur.body.republished).toBeTruthy();
  });

  it('10 equipe B: treinador B e aluno B recebem 404 em semana, PDF, sessões, alertas e pacote de A; contagens por SQL com o papel app da equipe B são zero para as tabelas de A', async () => {
    const reads: Array<[string, string]> = [
      ['coachB', `/v1/week-versions/${versionId}`],
      ['athleteB', `/v1/week-versions/${versionId}`],
      ['coachB', `/v1/week-versions/${versionId}/pdf?meta=1`],
      ['athleteB', `/v1/week-versions/${versionId}/pdf?meta=1`],
      ['coachB', `/v1/week-versions/${versionId}/diff`],
      ['coachB', `/v1/athletes/${seed.A.athlete.id}`],
      ['coachB', `/v1/athletes/${seed.A.athlete.id}/weeks`],
      ['coachB', `/v1/athletes/${seed.A.athlete.id}/sessions`],
      ['coachB', `/v1/sessions/${sessionId}`],
      ['athleteB', `/v1/sessions/${sessionId}`],
      ['coachB', `/v1/ai-requests/${aiRequestId}`],
    ];
    for (const [who, path] of reads) {
      const r = await api.get<Any>(path, { token: tok[who as keyof typeof tok] });
      expect.soft(r.status, `${who} GET ${path}`).toBe(404);
    }
    const seen = await api.post<Any>(`/v1/pain-alerts/${alertId}/seen`, {}, { token: tok.coachB });
    expect(seen.status).toBe(404);
    const alertsB = await api.get<Any>('/v1/pain-alerts', { token: tok.coachB });
    expect(alertsB.status).toBe(200);
    expect(alertsB.body.items.map((a: Any) => a.id)).not.toContain(alertId);
    const packB = await api.get<Any>('/v1/athletes/me/offline-pack', { token: tok.athleteB });
    expect(packB.status).toBe(200);
    expect(JSON.stringify(packB.body)).not.toContain(versionId);
    expect(JSON.stringify(packB.body)).not.toContain(seed.A.athlete.id);
    const curB = await api.get<Any>('/v1/athletes/me/weeks/current', { token: tok.athleteB });
    expect(curB.body.current).toBeNull();

    // RLS por SQL: o papel app no contexto da equipe B não vê nenhuma linha de A; no contexto de A, as mesmas consultas acham linhas.
    const tables = ['weeks', 'week_versions', 'week_days', 'week_blocks', 'week_items', 'pdf_artifacts', 'ai_requests', 'workout_sessions', 'workout_sets', 'pain_alerts', 'consents', 'athlete_profiles', 'athlete_marks', 'audit_log', 'users'];
    for (const t of tables) {
      expect.soft(await counter.count(B, t, 'tenant_id = $1::uuid', A), `${t} visto pela equipe B`).toBe(0);
      expect.soft(await counter.count(A, t, 'tenant_id = $1::uuid', A), `${t} visto pela equipe A`).toBeGreaterThan(0);
    }
  });
});
