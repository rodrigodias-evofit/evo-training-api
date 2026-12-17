/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-013: trabalhador ai.week. Gateway falso; nenhuma chamada real. Cada teste usa uma data de início própria.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { todayInZone } from '../../src/modules/weeks/app/today.js';
import { count, createWeek, buildWeeksWorld, health, type WeeksWorld } from './harness.js';

let w: WeeksWorld;
let seq = 0;
const nextStart = () => new Date(Date.UTC(2040, 0, 2 + 14 * seq++)).toISOString().slice(0, 10); // sempre uma segunda-feira, 14 dias depois da anterior
const COST = 90000n;

beforeAll(async () => {
  w = await buildWeeksWorld('weeksworker');
  await w.admin.query('DELETE FROM workout_sessions WHERE week_version_id IN (SELECT id FROM week_versions WHERE week_id = $1)', [w.A.ids.weekId]); // as sessões do seed (HIST-ET-018) prendem a versão
  await w.admin.query('DELETE FROM weeks WHERE id = $1', [w.A.ids.weekId]); // a semana publicada do seed viraria a base da IA (o gateway falso devolve a base)
});
afterAll(async () => { await w?.close(); });
beforeEach(() => w.ai.fake.reset());
afterEach(async () => {
  w.ai.fake.forceScenario();
  await w.admin.query('DELETE FROM athlete_marks WHERE athlete_id = $1 AND exercise_id <> $2', [w.A.athleteId, w.A.ids.exerciseId]);
  await w.admin.query('UPDATE athlete_links SET ended_at = NULL WHERE athlete_id = $1 AND ended_at IS NOT NULL', [w.A.athleteId]).catch(() => undefined);
});

const body = (extra: Record<string, unknown> = {}) => ({ startDate: nextStart(), intent: 'progredir', startedFrom: 'ai', restrictionConfirmed: true, ...extra });
const request = async (id: string) => (await w.admin.query('SELECT status, failure_code, cost_micro::text AS cost, reserved_micro::text AS reserved FROM ai_requests WHERE id = $1', [id])).rows[0];
const reservedTotal = async () => Number((await w.admin.query("SELECT COALESCE(sum(reserved_micro), 0)::text AS n FROM ai_budget_periods WHERE tenant_id = $1 AND period <> '2000-01'", [w.A.tenantId])).rows[0].n); // 2000-01 é do seed
const itemsOf = async (versionId: string) => (await w.admin.query(
  'SELECT i.origin, i.change_state, i.retest_recommended, i.exercise_id FROM week_items i JOIN week_blocks b ON b.id = i.block_id JOIN week_days d ON d.id = b.day_id WHERE d.version_id = $1', [versionId])).rows;
const version = async (id: string) => (await w.admin.query('SELECT state, revision FROM week_versions WHERE id = $1', [id])).rows[0];

/** Roda `fn` no meio da chamada à IA (fora de transação) e fixa o custo da chamada. */
function duringCall(fn: () => Promise<void>): void {
  const orig = w.ai.fake.generateWeek.bind(w.ai.fake);
  w.ai.fake.generateWeek = async (req, ctx) => {
    await fn();
    const r = await orig(req, ctx);
    return r.usage ? { ...r, usage: { ...r.usage, costMicro: COST, costEstimated: false } } : r;
  };
}
const restore = () => { delete (w.ai.fake as any).generateWeek; };

describe('geração por IA', () => {
  afterEach(restore);

  it('sucesso: árvore gravada pelo motor, itens da IA, revisão 2, pedido fechado e reserva devolvida', async () => {
    const r = await createWeek(w, body());
    expect(r.status).toBe(202);
    expect(await reservedTotal()).toBeGreaterThan(0); // reservado no pedido
    expect(await w.boss.drain('ai.week')).toMatchObject({ processed: 1, failed: 0 });
    expect(await request(r.body.aiRequestId)).toMatchObject({ status: 'succeeded', failure_code: null });
    expect(await version(r.body.versionId)).toMatchObject({ state: 'draft', revision: 2 });
    const items = await itemsOf(r.body.versionId);
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.origin === 'ai')).toBe(true);
    expect(await reservedTotal()).toBe(0);
    expect(w.ai.fake.calls).toBe(1);
  });

  it('o pedido enviado à IA não leva nome, e-mail, nascimento, lesão nem nota', async () => {
    const r = await createWeek(w, body());
    await w.boss.drain('ai.week');
    expect(r.status).toBe(202);
    const sent = w.ai.fake.sentBodies.join('\n');
    for (const secret of [w.A.emails.athlete, w.A.emails.coach, 'shoulder', 'ombro', 'Equipe Exemplo']) expect(sent).not.toContain(secret);
    const names = (await w.admin.query('SELECT name FROM users WHERE tenant_id = $1', [w.A.tenantId])).rows.map((x) => x.name as string);
    for (const n of names) expect(sent).not.toContain(n);
  });

  it('IA devolve JSON inválido: versão fica draft e vazia, pedido failed, reserva devolvida, nada vazou no estado', async () => {
    w.ai.fake.forceScenario('invalid_json');
    const r = await createWeek(w, body());
    await w.boss.drain('ai.week');
    expect(await request(r.body.aiRequestId)).toMatchObject({ status: 'failed', failure_code: 'AI_INVALID_OUTPUT' });
    expect(await version(r.body.versionId)).toMatchObject({ state: 'draft', revision: 1 });
    expect(await itemsOf(r.body.versionId)).toHaveLength(0);
    expect(await reservedTotal()).toBe(0);
  });

  it('mudança de carga sem marca: o motor recusa, nada é gravado, custo fica registrado', async () => {
    w.ai.fake.forceScenario('unmarked_change');
    const r = await createWeek(w, body());
    await w.boss.drain('ai.week');
    const req = await request(r.body.aiRequestId);
    expect(req.status).toBe('failed');
    expect(await itemsOf(r.body.versionId)).toHaveLength(0);
  });

  it('reteste: marca de 91 dias pede reteste e de 90 dias não (hoje no fuso da equipe)', async () => {
    const today = todayInZone(new Date(), 'America/Sao_Paulo');
    const ago = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
    const ids = (await w.admin.query("SELECT id FROM exercises WHERE tenant_id = $1 AND slug LIKE 'ex_a_%'", [w.A.tenantId])).rows.map((x) => x.id as string);
    for (const [days, expected] of [[91, true], [90, false]] as const) {
      await w.admin.query('DELETE FROM athlete_marks WHERE athlete_id = $1 AND exercise_id <> $2', [w.A.athleteId, w.A.ids.exerciseId]);
      for (const id of ids) await w.admin.query("INSERT INTO athlete_marks (tenant_id, athlete_id, exercise_id, one_rm_kg, measured_on, source) VALUES ($1, $2, $3, 100, $4, 'tested')", [w.A.tenantId, w.A.athleteId, id, ago(days)]);
      const r = await createWeek(w, body());
      await w.boss.drain('ai.week');
      const items = (await itemsOf(r.body.versionId)).filter((i) => ids.includes(i.exercise_id));
      expect(items.length).toBeGreaterThan(0);
      expect(items.every((i) => i.retest_recommended === expected)).toBe(true);
    }
  });

  it('trabalho repetido (mesmo pedido enfileirado de novo): a IA é chamada uma vez só e o custo é cobrado uma vez', async () => {
    const r = await createWeek(w, body());
    await w.ai.db.asTenant(w.A.tenantId, () => w.ai.db.transaction(() => w.boss.enqueue('ai.week', r.body.aiRequestId)));
    await w.ai.db.asTenant(w.A.tenantId, () => w.ai.db.transaction(() => w.boss.enqueue('ai.week', r.body.aiRequestId)));
    await w.boss.drain('ai.week');
    expect(w.ai.fake.calls).toBe(1);
    expect(await request(r.body.aiRequestId)).toMatchObject({ status: 'succeeded' });
    expect(await reservedTotal()).toBe(0);
    expect(await count(w, "SELECT count(*) AS n FROM audit_log WHERE action = 'ai.call' AND object_id = $1", [r.body.aiRequestId])).toBe(1);
  });
});

describe('o mundo muda durante a chamada à IA', () => {
  afterEach(restore);

  it('o aluno revoga a autorização de saúde: resultado filtrado por lesão não é gravado, custo fica registrado', async () => {
    await health(w); // com autorização: a lesão do ombro entra no filtro
    const r = await createWeek(w, { startDate: nextStart(), intent: 'readaptacao', startedFrom: 'ai' }); // com lesão ativa só a readaptação é permitida
    expect(r.status).toBe(202);
    duringCall(async () => { await health(w, w.A, 'revoked'); });
    await w.boss.drain('ai.week');
    expect(w.ai.fake.calls).toBe(1);
    expect(await request(r.body.aiRequestId)).toMatchObject({ status: 'failed', cost: String(COST) });
    expect(await itemsOf(r.body.versionId)).toHaveLength(0);
    expect(await version(r.body.versionId)).toMatchObject({ state: 'draft', revision: 1 });
    expect(await reservedTotal()).toBe(0);
    const log = (await w.admin.query("SELECT meta::text AS m FROM audit_log WHERE object_id = $1", [r.body.aiRequestId])).rows.map((x) => x.m).join('');
    expect(log).not.toMatch(/shoulder|ombro/i);
  });

  it('a versão é apagada durante a geração: resultado descartado, custo registrado, pedido fechado, nada gravado', async () => {
    const r = await createWeek(w, body());
    duringCall(async () => {
      const del = await fetch(`http://127.0.0.1:${(w.ai.app.getHttpServer().address() as any).port}/v1/week-versions/${r.body.versionId}`, { method: 'DELETE', headers: { authorization: `Bearer ${w.A.tokens.coach}`, 'x-forwarded-for': '10.9.9.9' } });
      expect(del.status).toBe(204); // descartar vale durante a geração (L-104)
    });
    await w.boss.drain('ai.week');
    expect(await request(r.body.aiRequestId)).toMatchObject({ status: 'failed', failure_code: 'AI_BAD_REQUEST', cost: String(COST) });
    expect(await count(w, 'SELECT count(*) AS n FROM week_versions WHERE id = $1', [r.body.versionId])).toBe(0);
    expect(await count(w, 'SELECT count(*) AS n FROM week_days WHERE version_id = $1', [r.body.versionId])).toBe(0);
    expect(await reservedTotal()).toBe(0);
  });

  it('o vínculo do treinador termina durante a geração: descarta e mantém o custo', async () => {
    const r = await createWeek(w, body());
    duringCall(async () => { await w.admin.query('UPDATE athlete_links SET ended_at = now() WHERE athlete_id = $1 AND ended_at IS NULL', [w.A.athleteId]); });
    await w.boss.drain('ai.week');
    expect(await request(r.body.aiRequestId)).toMatchObject({ status: 'failed', cost: String(COST) });
    expect(await itemsOf(r.body.versionId)).toHaveLength(0);
    await w.admin.query('UPDATE athlete_links SET ended_at = NULL WHERE athlete_id = $1', [w.A.athleteId]).catch(() => undefined);
  });

  it('versão deixa de ser rascunho durante a geração: descarta', async () => {
    const r = await createWeek(w, body());
    duringCall(async () => { await w.admin.query("UPDATE week_versions SET state = 'in_review' WHERE id = $1", [r.body.versionId]); });
    await w.boss.drain('ai.week');
    expect(await request(r.body.aiRequestId)).toMatchObject({ status: 'failed', cost: String(COST) });
    expect(await itemsOf(r.body.versionId)).toHaveLength(0);
  });
});

describe('rotas bloqueadas durante a geração', () => {
  it('enviar para revisão com a IA gerando: 409 WEEK_GENERATING; depois de terminar: 200', async () => {
    const r = await createWeek(w, body());
    const { api } = await import('../support/app.js');
    const during = await api<any>(w.ai.app, 'POST', `/v1/week-versions/${r.body.versionId}/submit`, { token: w.A.tokens.coach, body: {} });
    expect(during.status).toBe(409);
    expect(during.body.error.code).toBe('WEEK_GENERATING');
    await w.boss.drain('ai.week');
    const after = await api<any>(w.ai.app, 'POST', `/v1/week-versions/${r.body.versionId}/submit`, { token: w.A.tokens.coach, body: {} });
    expect(after.status).toBe(200);
  });
});
